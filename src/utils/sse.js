const { once } = require('node:events');

async function write(res, chunk, signal) {
  signal.throwIfAborted();
  if (!res.write(chunk)) await once(res, 'drain', { signal });
}

async function relay(source, res, signal, onEvent) {
  const decoder = new TextDecoder();
  let buffer = '';
  let data = [];
  let size = 0;
  function line(text) {
    if (text === '') {
      if (data.length) onEvent(data.join('\n'));
      data = [];
      size = 0;
    } else if (text.startsWith('data:') || text === 'data') {
      data.push(text.slice(5).replace(/^ /, ''));
      size += text.length;
    }
  }
  function consume(final) {
    let start = 0;
    for (let i = 0; i < buffer.length; i++) {
      if (buffer[i] !== '\n' && buffer[i] !== '\r') continue;
      if (!final && buffer[i] === '\r' && i === buffer.length - 1) break;
      line(buffer.slice(start, i));
      if (buffer[i] === '\r' && buffer[i + 1] === '\n') i++;
      start = i + 1;
    }
    buffer = buffer.slice(start);
    if (buffer.length + size > 1048576) throw Error('Oversized SSE event');
    if (final) {
      line(buffer);
      line('');
    }
  }
  for await (const chunk of source) {
    buffer += decoder.decode(chunk, { stream: true });
    consume(false);
    await write(res, chunk, signal);
  }
  buffer += decoder.decode();
  consume(true);
}

module.exports = { relay, write };
