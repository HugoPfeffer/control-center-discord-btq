import { generateBot } from './scaffold.js';

const [id, ...options] = process.argv.slice(2);
if (
  !id ||
  !(
    options.length === 0 ||
    (options.length === 2 && options[0] === '--lang' && options[1] === 'ts')
  )
) {
  console.error('Usage: pnpm new-bot <id> [--lang ts]');
  process.exitCode = 1;
} else {
  try {
    generateBot(process.cwd(), id);
    console.log(`Created bots/${id}. See docs/playbooks/new-bot.md for Compose and Discord setup.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
