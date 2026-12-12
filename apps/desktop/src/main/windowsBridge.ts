import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import type { ActiveWindowContext } from './offlineRefiner';

const PS_INIT_SCRIPT = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class ZAssistWin32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public const byte VK_CONTROL = 0x11;
  public const byte VK_V = 0x56;
  public const uint KEYEVENTF_KEYUP = 0x0002;

  public static void PasteCtrlV() {
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_V, 0, 0, UIntPtr.Zero);
    keybd_event(VK_V, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }

  public static string GetActiveWindowJson() {
    IntPtr hwnd = GetForegroundWindow();
    if (hwnd == IntPtr.Zero) return "{\\"title\\":\\"\\",\\"processName\\":\\"\\"}";
    StringBuilder sb = new StringBuilder(512);
    GetWindowText(hwnd, sb, sb.Capacity);
    uint pid = 0;
    GetWindowThreadProcessId(hwnd, out pid);
    string procName = "";
    try {
      procName = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName;
    } catch {}
    string title = sb.ToString().Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", "").Replace("\\n", "");
    string proc = procName.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
    return "{\\"title\\":\\"" + title + "\\",\\"processName\\":\\"" + proc + "\\"}";
  }
}
"@
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $cmd = $line.Trim()
  if ($cmd -eq "ACTIVE_WINDOW") {
    Write-Output ([ZAssistWin32]::GetActiveWindowJson())
  } elseif ($cmd -eq "PASTE") {
    [ZAssistWin32]::PasteCtrlV()
    Write-Output "OK"
  } elseif ($cmd -eq "EXIT") {
    break
  }
}
`;

/**
 * Lightweight persistent PowerShell Win32 helper on Windows
 * for active-window detection and simulated Ctrl+V paste.
 */
export class WindowsBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private queue: Array<{
    resolve: (val: string) => void;
    reject: (err: Error) => void;
  }> = [];
  private buffer = '';

  private ensureStarted(): ChildProcessWithoutNullStreams | null {
    if (process.platform !== 'win32') return null;
    if (this.proc && !this.proc.killed) return this.proc;

    const encoded = Buffer.from(PS_INIT_SCRIPT, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    child.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      let idx = this.buffer.indexOf('\n');
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        const pending = this.queue.shift();
        pending?.resolve(line);
        idx = this.buffer.indexOf('\n');
      }
    });

    child.on('exit', () => {
      this.proc = null;
      while (this.queue.length > 0) {
        this.queue.shift()?.reject(new Error('Windows helper exited.'));
      }
    });

    this.proc = child;
    return child;
  }

  private sendCommand(command: string): Promise<string> {
    const child = this.ensureStarted();
    if (!child) return Promise.resolve('');

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((item) => item.resolve === wrappedResolve);
        if (idx !== -1) this.queue.splice(idx, 1);
        resolve('');
      }, 2000);

      const wrappedResolve = (val: string) => {
        clearTimeout(timer);
        resolve(val);
      };
      const wrappedReject = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };

      this.queue.push({ resolve: wrappedResolve, reject: wrappedReject });
      child.stdin.write(`${command}\n`);
    });
  }

  async getActiveWindowContext(): Promise<ActiveWindowContext> {
    try {
      const line = await this.sendCommand('ACTIVE_WINDOW');
      if (!line) return { title: '', processName: '' };
      return JSON.parse(line) as ActiveWindowContext;
    } catch {
      return { title: '', processName: '' };
    }
  }

  async simulateCtrlV(): Promise<void> {
    try {
      await this.sendCommand('PASTE');
    } catch {
      // Non-fatal fallback
    }
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.write('EXIT\n');
        this.proc.kill();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.proc = null;
  }
}
