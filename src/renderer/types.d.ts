import type { JibamApi } from '../shared/ipc';

declare global {
  interface Window {
    jibamApi: JibamApi;
  }
}

export {};
