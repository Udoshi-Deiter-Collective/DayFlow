import { createServer, type Socket } from 'node:net';
import { expect, it } from 'vitest';
import { createSmtpMailer, SMTP_TIMEOUTS } from './mailer.js';

it('gives up on a mail server that accepts the connection and then says nothing', async () => {
  const sockets: Socket[] = [];
  const server = createServer((socket) => sockets.push(socket));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    const mailer = createSmtpMailer(`smtp://127.0.0.1:${port}`, 'DayFlow <a@example.test>', {
      dnsTimeout: 200,
      connectionTimeout: 200,
      greetingTimeout: 200,
      socketTimeout: 200,
    });
    await expect(
      mailer.sendSecurityAlert({ to: 'b@example.test', subject: 's', summary: 't' }),
    ).rejects.toThrow();
  } finally {
    for (const socket of sockets) socket.destroy();
    server.close();
  }
}, 3000);

it('answers before the web clients stop waiting', () => {
  const total = Object.values(SMTP_TIMEOUTS).reduce((sum, ms) => sum + ms, 0);
  expect(total).toBeLessThan(45_000);
});
