// Pipe the copied Sout webhook URL through stdin. Never put its secret in argv or send
// to the clipboard hostname. This test always targets the local receiver on port 3101.
import { request } from 'node:http';
import { randomInt } from 'node:crypto';

export async function submit(input, port = 3101, number = randomInt(10, 100)) {
  const match = input.trim().match(/^(?:https:\/\/[\w.-]+(?::\d+)?|http:\/\/127\.0\.0\.1:\d+)(\/webhooks\/ba9chich\/[\w-]{43})$/);
  if (!match) throw new Error();
  const paymentID = -Date.now();
  const message = 'ahla bik ya bro, 3andi ' + number + ' diamonds, chnowa rayek?';
  const result = await new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, method: 'POST', path: match[1],
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5000) }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    req.on('error', reject);
    req.end(JSON.stringify({ paymentID, message, amount: 10, asset: { name: 'Diamond' },
      donor: { username: 'local_test' } }));
  });
  return { result, paymentID, message };
}

async function main() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 1024) throw new Error();
  }
  const { result, paymentID, message } = await submit(input);
  console.log('Local synthetic delivery · HTTP', result, '· payment', paymentID, '· 10 Diamond');
  if (result === 200) console.log(message);
  else process.exitCode = 1;
}

if (import.meta.main) main().catch(() => {
  console.error('Check the local receiver on port 3101 and copy the enabled webhook URL again.');
  process.exitCode = 1;
});
