import path from 'node:path';
import { resolvePaths } from './paths.js';
import {
  validatePromptCommand,
  scoreRun,
  compareRuns,
  formatCompare,
  listErrors,
  formatErrors,
  formatSummary,
  modelsCommand,
  preflightCommand,
  runCommand,
} from './commands.js';

export const HELP = `Usage: node bin/evalkit.js <command> [options]

Commands:
  models --provider nvidia|gemini      List model IDs from the provider's /models endpoint (needs that key in .env)
  preflight                            5 live AG News dev calls using config/model.json; prints model IDs, raw + parsed output, PASS/FAIL
  run --prompt <path> --split dev|test [--allow-test] [--limit N]
                                       Run a prompt variant; writes runs/<dataset>/<split>/<prompt_name>/
                                       (--split test requires --allow-test; --limit is for debugging and writes under cache/debug-runs/)
  score --run <dir>                    Offline: re-parse raw outputs and recompute metrics.json
  compare --runs <dir> [<dir> ...]     Dev table with deltas and paired-bootstrap delta CIs vs the first run
  errors --run <dir> [--limit N]       Misclassified rows with gold, prediction and text
  validate-prompt <path>               Validate a prompt file; exits non-zero on failure
  help                                 Show this help

Model and provider come from config/model.json; max_tokens per dataset comes from config/decoding.json (temperature is fixed at 0); .env holds API keys only.`;

const MULTI = new Set(['runs']);
const FLAGS = new Set(['allow-test', 'help']);

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') {
      args.help = true;
    } else if (a.startsWith('--')) {
      const key = a.slice(2);
      if (FLAGS.has(key)) args[key] = true;
      else if (MULTI.has(key)) {
        args[key] = [];
        while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) args[key].push(argv[++i]);
      } else {
        if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`--${key} needs a value`);
        args[key] = argv[++i];
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

// Options and number of positional arguments each command accepts; anything else is an error.
const COMMAND_OPTIONS = {
  models: { options: ['provider'], positional: 0 },
  preflight: { options: [], positional: 0 },
  run: { options: ['prompt', 'split', 'allow-test', 'limit'], positional: 0 },
  score: { options: ['run'], positional: 0 },
  compare: { options: ['runs'], positional: 0 },
  errors: { options: ['run', 'limit'], positional: 0 },
  'validate-prompt': { options: [], positional: 1 },
};

function checkArgs(command, args, rest) {
  const spec = COMMAND_OPTIONS[command];
  if (!spec) throw new Error(`unknown command "${command}". Run "node bin/evalkit.js help".`);
  const unknown = Object.keys(args).filter((k) => k !== '_' && !spec.options.includes(k));
  if (unknown.length) {
    const allowed = spec.options.length ? spec.options.map((o) => `--${o}`).join(', ') : 'none';
    throw new Error(`${command}: unknown option(s) ${unknown.map((k) => `--${k}`).join(', ')} (allowed: ${allowed})`);
  }
  if (rest.length > spec.positional) throw new Error(`${command}: unexpected argument(s): ${rest.slice(spec.positional).join(' ')}`);
}

function intOption(value, name) {
  if (value === undefined) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--${name} must be a positive integer`);
  return n;
}

export async function main(argv, { paths = resolvePaths(), log = console.log, env = process.env } = {}) {
  const args = parseArgs(argv);
  const [command, ...rest] = args._;
  if (!command || command === 'help' || args.help) {
    log(HELP);
    return 0;
  }
  checkArgs(command, args, rest);
  const abs = (p) => path.resolve(p);

  switch (command) {
    case 'models': {
      const ids = await modelsCommand({ providerName: args.provider, paths, env });
      ids.forEach((id) => log(id));
      log(`(${ids.length} models)`);
      return 0;
    }
    case 'preflight': {
      const { pass } = await preflightCommand({ paths, env, log });
      return pass ? 0 : 1;
    }
    case 'run': {
      if (!args.prompt || !args.split) throw new Error('run needs --prompt <path> --split dev|test');
      const { outDir, meta, metrics } = await runCommand({
        promptPath: abs(args.prompt),
        split: args.split,
        allowTest: Boolean(args['allow-test']),
        limit: intOption(args.limit, 'limit'),
        paths,
        env,
        log,
      });
      log(formatSummary(metrics, meta));
      log(`  live calls ${meta.live_calls}, cache hits ${meta.cache_hits}`);
      log(`output: ${outDir}`);
      return 0;
    }
    case 'score': {
      if (!args.run) throw new Error('score needs --run <dir>');
      const { meta, metrics, changed } = scoreRun({ runDir: abs(args.run), paths });
      log(formatSummary(metrics, meta));
      if (changed) log(`  ${changed} prediction(s) changed on re-parse`);
      return 0;
    }
    case 'compare': {
      if (!args.runs?.length) throw new Error('compare needs --runs <dir> [<dir> ...]');
      log(formatCompare(compareRuns({ runDirs: args.runs.map(abs), paths })));
      return 0;
    }
    case 'errors': {
      if (!args.run) throw new Error('errors needs --run <dir>');
      log(formatErrors(listErrors({ runDir: abs(args.run), dataDir: paths.dataDir, limit: intOption(args.limit, 'limit') })));
      return 0;
    }
    case 'validate-prompt': {
      const file = rest[0];
      if (!file) throw new Error('validate-prompt needs <path>');
      const { ok, errors } = validatePromptCommand({ promptPath: abs(file), paths });
      if (ok) log(`OK ${file}`);
      else log(`INVALID ${file}\n  - ${errors.join('\n  - ')}`);
      return ok ? 0 : 1;
    }
  }
  throw new Error(`unknown command "${command}"`);
}
