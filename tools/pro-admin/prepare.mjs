import { prepareAdmin } from '../prepare-admin.mjs';

await prepareAdmin(import.meta.url, 'admin.js', process.argv[2]);
