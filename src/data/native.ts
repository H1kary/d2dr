import { z } from 'zod';
import { isTauri } from './http';

/** Desktop-only commands from src-tauri/src/lib.rs: GSI receiver, screen capture, diagnostics. */

const GsiEventSchema = z.object({
  matchId: z.string().nullable(),
  gameState: z.string().nullable(),
  team: z.string().nullable(),
  teamSlot: z.number().int().nullable(),
  heroId: z.number().int().nullable(),
});

export type GsiEvent = z.infer<typeof GsiEventSchema>;

/** Returned by capture_top when the Dota 2 window is minimized or covered: the bar isn't on screen. */
export const CAPTURE_COVERED = 'covered';

export const isDesktop = isTauri;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export const gsiStart = (token: string) => invoke<void>('gsi_start', { token });
export const gsiStop = () => invoke<void>('gsi_stop');
/** Writes the GSI config into the Dota 2 folder; resolves to its path. */
export const gsiInstall = (token: string) => invoke<string>('gsi_install', { token });
/** Top of the Dota 2 screen: [u32 width][u32 height][RGBA...]. */
export const captureTop = () => invoke<ArrayBuffer>('capture_top');
/** Saves the last capture, GSI payload and the given report; resolves to the folder. */
export const diagSave = (report: string) => invoke<string>('diag_save', { report });

/** Subscribes to GSI updates; malformed events are dropped. Resolves to the unsubscribe function. */
export async function onGsi(handler: (e: GsiEvent) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<unknown>('gsi', (e) => {
    const parsed = GsiEventSchema.safeParse(e.payload);
    if (parsed.success) handler(parsed.data);
  });
}
