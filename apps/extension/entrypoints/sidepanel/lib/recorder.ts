export interface RecordedAudio {
  blob: Blob;
  mimeType: string;
  durationMs: number;
}

export class MicrophoneError extends Error {
  readonly isPermissionDenied: boolean;

  constructor(message: string, isPermissionDenied = false) {
    super(message);
    this.name = 'MicrophoneError';
    this.isPermissionDenied = isPermissionDenied;
  }
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
];

function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return '';
  }
  for (const candidate of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

function mapMediaError(error: unknown): MicrophoneError {
  if (error instanceof MicrophoneError) {
    return error;
  }
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return new MicrophoneError(
          'Microphone permission was denied. Allow microphone access and try again.',
          true,
        );
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return new MicrophoneError('No microphone device was found on this system.');
      case 'NotReadableError':
      case 'TrackStartError':
        return new MicrophoneError(
          'Microphone is currently busy or unavailable in another application.',
        );
      default:
        return new MicrophoneError(`Microphone error: ${error.message || error.name}`);
    }
  }
  if (error instanceof Error) {
    return new MicrophoneError(error.message);
  }
  return new MicrophoneError('Failed to access microphone.');
}

/**
 * Manages a single active MediaRecorder session and guarantees stream cleanup.
 */
export class VoiceRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private isStarting = false;
  private mimeType = 'audio/webm';

  get active(): boolean {
    return this.isStarting || this.mediaRecorder?.state === 'recording';
  }

  async start(): Promise<void> {
    if (this.active) {
      throw new MicrophoneError('A recording session is already active.');
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new MicrophoneError('Audio recording is not supported in this browser.');
    }

    this.isStarting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const chosenMimeType = selectSupportedMimeType();
      const recorder = chosenMimeType
        ? new MediaRecorder(stream, { mimeType: chosenMimeType })
        : new MediaRecorder(stream);

      this.stream = stream;
      this.mediaRecorder = recorder;
      this.chunks = [];
      this.mimeType = recorder.mimeType || chosenMimeType || 'audio/webm';
      this.startedAt = Date.now();

      recorder.addEventListener('dataavailable', (event) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
        }
      });

      recorder.start(250);
    } catch (error) {
      this.cleanup();
      throw mapMediaError(error);
    } finally {
      this.isStarting = false;
    }
  }

  async stop(): Promise<RecordedAudio> {
    const recorder = this.mediaRecorder;
    if (!recorder || recorder.state === 'inactive') {
      this.cleanup();
      throw new MicrophoneError('No active recording to stop.');
    }

    const durationMs = Math.max(0, Date.now() - this.startedAt);
    const mimeType = this.mimeType;

    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        const handleStop = () => {
          cleanupListeners();
          resolve(new Blob(this.chunks, { type: mimeType }));
        };
        const handleError = () => {
          cleanupListeners();
          reject(new MicrophoneError('Recording stopped unexpectedly due to a device error.'));
        };
        const cleanupListeners = () => {
          recorder.removeEventListener('stop', handleStop);
          recorder.removeEventListener('error', handleError);
        };

        recorder.addEventListener('stop', handleStop);
        recorder.addEventListener('error', handleError);
        recorder.stop();
      });

      if (durationMs < 250 || blob.size < 200) {
        throw new MicrophoneError(
          'Recording was too short. Hold and speak for at least half a second.',
        );
      }

      return { blob, mimeType: blob.type || mimeType, durationMs };
    } finally {
      this.cleanup();
    }
  }

  cleanup(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // Ignore stop errors during forced cleanup.
      }
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.isStarting = false;
  }
}
