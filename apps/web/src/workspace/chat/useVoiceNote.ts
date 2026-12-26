import { useEffect, useRef, useState } from 'react';

/** Record, then send what was recorded. Leaving the chat drops it. */
export function useVoiceNote(send: (file: File) => void, fail: (why: string) => void) {
  const [isRecording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const isDropped = useRef(false);

  useEffect(() => {
    isDropped.current = false;
    return () => {
      isDropped.current = true;
      recorder.current?.stop();
    };
  }, []);

  const start = async (): Promise<void> => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const next = new MediaRecorder(stream);
    const parts: Blob[] = [];
    next.ondataavailable = (e) => parts.push(e.data);
    next.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      recorder.current = null;
      setRecording(false);
      if (isDropped.current) return;
      const type = next.mimeType.split(';')[0] || 'audio/webm';
      const ending = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      send(new File(parts, `Voice message.${ending}`, { type }));
    };
    recorder.current = next;
    next.start();
    setRecording(true);
  };

  return {
    canRecord: typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices,
    isRecording,
    toggle(): void {
      if (recorder.current) recorder.current.stop();
      else start().catch(() => fail('The microphone could not be used.'));
    },
  };
}
