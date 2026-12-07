// Placeholder for root scripts whose implementation lands in a later milestone.
// Usage: node tools/scripts/not-yet.mjs <script-name> <milestone>
const [name, milestone] = process.argv.slice(2);
console.error(
  `\`pnpm ${name}\` is implemented in milestone ${milestone}. See docs/08-stage-1-plan.md.`,
);
process.exit(1);
