import type { AiSongRecreatorProps } from './AiSongRecreator';

type AudioAiToolsSessionOwner = symbol;

let sessionOwner: AudioAiToolsSessionOwner | null = null;
let session: AiSongRecreatorProps | null = null;
const listeners = new Set<() => void>();

export const subscribeAudioAiToolsSession = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getAudioAiToolsSession = () => session;

const notifyListeners = () => {
  listeners.forEach(listener => listener());
};

export const registerAudioAiToolsSession = (owner: AudioAiToolsSessionOwner) => {
  sessionOwner = owner;
  session = null;
  notifyListeners();

  return () => {
    if (sessionOwner !== owner) return;
    sessionOwner = null;
    session = null;
    notifyListeners();
  };
};

export const updateAudioAiToolsSession = (
  owner: AudioAiToolsSessionOwner,
  nextSession: AiSongRecreatorProps,
) => {
  if (sessionOwner !== owner || Object.is(session, nextSession)) return;
  session = nextSession;
  notifyListeners();
};
