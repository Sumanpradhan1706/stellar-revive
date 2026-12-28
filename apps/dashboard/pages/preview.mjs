import console from 'node:console';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { inventory, mime, headers, route } from './release.mjs';
// Serve only the prevalidated in-memory distribution. No URL becomes a disk path.
const files = inventory(join(import.meta.dirname, 'dist'));
const rules = files.get('_headers').toString();
const server = createServer((req, res) => {
  if (
    req.headers.host !== '127.0.0.1:' + server.address().port ||
    !['GET', 'HEAD'].includes(req.method)
  ) {
    res.writeHead(403).end();
    return;
  }
  const { status, location, file } = route(files, req.url);
  if (location) {
    res.writeHead(status, { Location: location }).end();
    return;
  }
  const policy = headers(
    rules,
    status === 404 ? '/404' : req.url.split('?')[0],
  );
  res.writeHead(status, { ...policy, 'Content-Type': mime(file) });
  res.end(files.get(file));
});
server.listen(0, '127.0.0.1', () =>
  console.log(
    'Local static preview http://127.0.0.1:' + server.address().port + '/',
  ),
);
