import { readFile, appendFile } from 'node:fs/promises';
import { URL } from 'node:url';
const inter = await readFile(
  new URL('node_modules/@fontsource-variable/inter/LICENSE', import.meta.url),
  'utf8',
);
await appendFile(
  new URL('dist/licenses.md', import.meta.url),
  '\n## Inter Latin variable font\n\n' + inter,
);
