const grantBtn = document.getElementById('grant-btn') as HTMLButtonElement | null;
const statusEl = document.getElementById('status');

async function requestPermission() {
  if (!statusEl) return;
  statusEl.textContent = 'Requesting microphone permission...';
  statusEl.className = 'status';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    statusEl.textContent =
      'Microphone access granted! You can close this tab and record in the ZAssist side panel.';
    statusEl.className = 'status ok';
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Microphone permission was denied.';
    statusEl.textContent = `Could not enable microphone: ${message}`;
    statusEl.className = 'status err';
  }
}

grantBtn?.addEventListener('click', () => {
  void requestPermission();
});
