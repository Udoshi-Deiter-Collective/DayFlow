export declare const PORT_STEP: number;
export declare function readTestSlot(env?: Readonly<Record<string, string | undefined>>): number;
export declare function testSlotOrExit(env?: Readonly<Record<string, string | undefined>>): number;
export declare function slotPort(slot: number, port: number): number;
export declare function slotName(slot: number, name: string): string;
