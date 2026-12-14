import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
const root=fileURLToPath(new URL('..',import.meta.url));
if(!process.argv[2])throw Error('Specify a staging directory.');
await build({root,configFile:false,publicDir:false,build:{outDir:path.resolve(process.argv[2]),emptyOutDir:false,
  target:'node24',lib:{entry:path.join(root,'integration/knowledge-codecs.js'),formats:['es'],fileName:()=>'knowledge-codecs.js'}}});
