// Corre dentro del contenedor de n8n: completa el flujo con tus claves y lo importa.
const fs = require('fs');
const { execFileSync } = require('child_process');

const falta = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_USER_IDS', 'GEMINI_API_KEY'].filter((v) => !process.env[v]);
if (falta.length) throw new Error('Falta completar en .env: ' + falta.join(', '));
const { TELEGRAM_BOT_TOKEN: token, GEMINI_API_KEY: gemini, DB_PASSWORD } = process.env;
if (!/^\d+:[\w-]+$/.test(token)) throw new Error('TELEGRAM_BOT_TOKEN no tiene el formato de BotFather');
if (!/^[\w.-]+$/.test(gemini)) throw new Error('GEMINI_API_KEY tiene caracteres inesperados');
const ids = process.env.TELEGRAM_USER_IDS.split(',').map((s) => s.trim()).filter(Boolean);
if (!ids.length || ids.some((s) => !/^\d+$/.test(s))) throw new Error('TELEGRAM_USER_IDS: números separados por comas');

const flujo = JSON.parse(fs.readFileSync('/bot/flujo.json', 'utf8')
  .replaceAll('__TELEGRAM_BOT_TOKEN__', token)
  .replaceAll('__GEMINI_API_KEY__', gemini));
flujo.id = 'gestorgastos0001';
flujo.active = false;

const credenciales = [
  { id: 'gestorpg00000001', name: 'Base de gastos', type: 'postgres',
    data: { host: 'postgres', port: 5432, database: 'finanzas', user: 'finanzas', password: DB_PASSWORD, ssl: 'disable' } },
  { id: 'gestortg00000001', name: 'Bot de Telegram', type: 'telegramApi', data: { accessToken: token } }
];
for (const nodo of flujo.nodes) {
  for (const c of credenciales) {
    const tipo = c.type === 'postgres' ? 'n8n-nodes-base.postgres' : 'n8n-nodes-base.telegram';
    if (nodo.type === tipo) nodo.credentials = { [c.type]: { id: c.id, name: c.name } };
  }
  if (nodo.name === '05 - ¿Hay Updates?') {
    nodo.parameters.conditions.conditions = ids.map((id, i) => ({
      id: 'usuario-' + i,
      leftValue: '={{ $json.message?.from?.id ?? $json.callback_query?.from?.id }}',
      rightValue: Number(id),
      operator: { type: 'number', operation: 'equals' }
    }));
  }
}

const n8n = (...args) => execFileSync('n8n', args, { stdio: 'inherit' });
const tmp = fs.mkdtempSync('/tmp/gastos-');
try {
  fs.writeFileSync(tmp + '/credenciales.json', JSON.stringify(credenciales), { mode: 0o600 });
  fs.writeFileSync(tmp + '/flujo.json', JSON.stringify([flujo]), { mode: 0o600 });
  n8n('import:credentials', '--input=' + tmp + '/credenciales.json');
  n8n('import:workflow', '--input=' + tmp + '/flujo.json');
  n8n('publish:workflow', '--id=' + flujo.id);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
