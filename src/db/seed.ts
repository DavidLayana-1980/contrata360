import * as dotenv from 'dotenv';
import { runCatalogSeed } from './bootstrap-data.ts';

dotenv.config();

runCatalogSeed(true)
  .then(() => {
    console.log('Seed completado correctamente en PostgreSQL.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('Error ejecutando seed:', err);
    process.exit(1);
  });