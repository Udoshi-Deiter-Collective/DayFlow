import { useEffect, useState } from 'react';
import { loadSettings, setRaised } from './alerts';

/** Which chats may alert. Null: alerts are not offered, so no chat shows the choice. */
export function useRaised(): {
  readonly rooms: readonly string[] | null;
  readonly toggle: (roomId: string) => Promise<void>;
} {
  const [rooms, setRooms] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let isCurrent = true;
    void loadSettings().then((found) => {
      if (isCurrent && found !== null) setRooms(found.raisedRooms);
    });
    return () => {
      isCurrent = false;
    };
  }, []);
  const toggle = async (roomId: string): Promise<void> => {
    if (rooms === null) return;
    const isRaised = rooms.includes(roomId);
    await setRaised(roomId, !isRaised);
    setRooms(isRaised ? rooms.filter((r) => r !== roomId) : [...rooms, roomId]);
  };
  return { rooms, toggle };
}
