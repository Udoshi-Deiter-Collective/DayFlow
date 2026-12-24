/** One Matrix session: the user part of the Matrix ID and the device it runs on. */
export interface MatrixDevice {
  readonly localpart: string;
  readonly matrixDeviceId: string;
}
