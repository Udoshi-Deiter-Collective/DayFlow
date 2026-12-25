/** A time of the relay, as local date and time of this browser: "25 December at 15:40". */
export const dayAndTime = (at: number): string => {
  const date = new Date(at);
  const day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${day} at ${time}`;
};
