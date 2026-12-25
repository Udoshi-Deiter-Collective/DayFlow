import { createServer, type Socket } from 'node:net';
import { expect, it } from 'vitest';
import { createSmtpMailer, SMTP_TIMEOUTS, TIMED_NOTICE_LIMIT_MS, takenWithin } from './mailer.js';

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

/** A mail server that speaks just enough SMTP. It keeps what it was given. */
async function fakeMailServer(behaviour: 'takes' | 'refuses_address' | 'silent_after_data') {
  const sockets: Socket[] = [];
  const mails: string[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    let inData = false;
    let data = '';
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (inData) {
        data += text;
        if (!data.endsWith('\r\n.\r\n')) return;
        inData = false;
        mails.push(data);
        data = '';
        if (behaviour !== 'silent_after_data') socket.write('250 taken\r\n');
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === 'EHLO' || verb === 'HELO') socket.write('250 test\r\n');
        else if (verb === 'MAIL') socket.write('250 ok\r\n');
        else if (verb === 'RCPT') {
          socket.write(behaviour === 'refuses_address' ? '550 no such user\r\n' : '250 ok\r\n');
        } else if (verb === 'DATA') {
          inData = true;
          socket.write('354 go on\r\n');
        } else if (verb === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `smtp://127.0.0.1:${port}`,
    mails,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

const NOTICE = {
  to: 'b@example.test',
  subject: 'someone asked',
  text: 'First.\n\nSecond: https://x.test/p#t',
};

it('sends a timed notice as it is, and resolves when the mail server has taken it', async () => {
  const server = await fakeMailServer('takes');
  try {
    const mailer = createSmtpMailer(server.url, 'DayFlow <a@example.test>');
    await mailer.sendTimedNotice(NOTICE);
    expect(server.mails).toHaveLength(1);
    const mail = server.mails[0]?.replaceAll('=\r\n', '') ?? '';
    expect(mail).toContain('Subject: DayFlow security notice: someone asked');
    expect(mail).toContain('To: b@example.test');
    // The text is the whole body: nothing is put before or after it.
    expect(mail.split('\r\n\r\n').slice(1).join('\r\n\r\n')).toBe(
      'First.\r\n\r\nSecond: https://x.test/p#t\r\n.\r\n',
    );
  } finally {
    server.close();
  }
}, 5000);

it('rejects a timed notice whose address the mail server refuses', async () => {
  const server = await fakeMailServer('refuses_address');
  try {
    const mailer = createSmtpMailer(server.url, 'DayFlow <a@example.test>');
    await expect(mailer.sendTimedNotice(NOTICE)).rejects.toThrow();
    expect(server.mails).toEqual([]);
  } finally {
    server.close();
  }
}, 5000);

it('rejects a timed notice that the mail server has not taken within the limit', async () => {
  const server = await fakeMailServer('silent_after_data');
  try {
    // The connection itself would wait far longer.
    const mailer = createSmtpMailer(server.url, 'DayFlow <a@example.test>', SMTP_TIMEOUTS, 150);
    const started = Date.now();
    await expect(mailer.sendTimedNotice(NOTICE)).rejects.toThrow('took too long');
    expect(Date.now() - started).toBeLessThan(2000);
  } finally {
    server.close();
  }
}, 5000);

it('keeps the limit of a timed notice at 10 seconds, below what the wait allows for its start', async () => {
  expect(TIMED_NOTICE_LIMIT_MS).toBe(10_000);
  await expect(takenWithin(Promise.resolve('taken'), 50)).resolves.toBe('taken');
  await expect(takenWithin(Promise.reject(new Error('down')), 50)).rejects.toThrow('down');
  await expect(takenWithin(new Promise(() => {}), 20)).rejects.toThrow('took too long');
});
