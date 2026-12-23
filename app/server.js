const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.DB_HOST || 'postgres',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'finanzas',
  user: process.env.DB_USER || 'finanzas',
  password: process.env.DB_PASSWORD,
  max: 5
});

const sendJson = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

const STATIC = {
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/sw.js': ['sw.js', 'application/javascript'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png']
};

const readBody = (req) => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 1e5) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); } });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error('JSON inválido')); } });
  req.on('error', reject);
});

// Valida y normaliza un movimiento; lanza Error con mensaje claro para el usuario
async function validarMovimiento(b) {
  const tipo = b.tipo;
  if (!['Gasto', 'Ingreso', 'Transferencia'].includes(tipo)) throw new Error('Elegí el tipo de movimiento');
  const monto = Number(String(b.monto).replace(',', '.'));
  if (!(monto > 0)) throw new Error('El monto tiene que ser mayor a cero');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.fecha || '')) throw new Error('Fecha inválida');
  const origen = Number(b.cuenta_origen_id);
  if (!origen) throw new Error('Elegí la cuenta');
  const { rows: cu } = await pool.query('SELECT id, moneda FROM cuentas WHERE id = $1', [origen]);
  if (!cu.length) throw new Error('Cuenta inexistente');
  let destino = null, categoria = null;
  if (tipo === 'Transferencia') {
    destino = Number(b.cuenta_destino_id);
    if (!destino) throw new Error('Elegí la cuenta destino');
    if (destino === origen) throw new Error('Origen y destino no pueden ser la misma cuenta');
    const { rows: cd } = await pool.query('SELECT moneda FROM cuentas WHERE id = $1', [destino]);
    if (!cd.length) throw new Error('Cuenta destino inexistente');
  } else {
    categoria = Number(b.categoria_id);
    if (!categoria) throw new Error('Elegí la categoría');
    const { rows: ca } = await pool.query('SELECT tipo FROM categorias WHERE id = $1', [categoria]);
    if (!ca.length || ca[0].tipo !== tipo) throw new Error('La categoría no corresponde al tipo');
  }
  return {
    fecha: b.fecha, tipo, monto, moneda: cu[0].moneda,
    origen, destino, categoria,
    descripcion: (b.descripcion || '').toString().trim().slice(0, 500) || null
  };
}

// Columnas extra para color e ícono elegidos desde la app (no afectan a los datos existentes)
pool.query(`ALTER TABLE categorias ADD COLUMN IF NOT EXISTS color varchar(9), ADD COLUMN IF NOT EXISTS icono varchar(16);
            ALTER TABLE cuentas ADD COLUMN IF NOT EXISTS color varchar(9)`)
  .catch((e) => console.error('No se pudieron agregar columnas', e.message));

const colorValido = (c) => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : null);

async function administrar(tabla, metodo, id, b) {
  const esCat = tabla === 'categorias';
  const usosSql = esCat
    ? 'SELECT COUNT(*)::int AS n FROM movimientos WHERE categoria_id = $1'
    : 'SELECT COUNT(*)::int AS n FROM movimientos WHERE cuenta_origen_id = $1 OR cuenta_destino_id = $1';
  const usos = id ? (await pool.query(usosSql, [id])).rows[0].n : 0;
  let actual = null;
  if (id) {
    actual = (await pool.query(`SELECT * FROM ${tabla} WHERE id = $1`, [id])).rows[0];
    if (!actual) throw new Error('No existe');
  }
  if (metodo === 'DELETE') {
    if (!id) throw new Error('Falta el id');
    if (usos) throw new Error(`No se puede borrar: tiene ${usos} movimientos. Destildá "Activo" para ocultarla sin perder el historial.`);
    await pool.query(`DELETE FROM ${tabla} WHERE id = $1`, [id]);
    return { ok: true };
  }
  const nombre = (b.nombre || '').toString().trim();
  if (!nombre || nombre.length > 80) throw new Error('Escribí un nombre (hasta 80 letras)');
  if (/["'<>\\`&]/.test(nombre + (b.icono || ''))) throw new Error('No uses comillas ni los signos < > & \\ en el nombre o ícono');
  const activa = b.activa !== false;
  const color = colorValido(b.color);
  if (esCat) {
    const tipo = b.tipo;
    if (!['Gasto', 'Ingreso'].includes(tipo)) throw new Error('Elegí Gasto o Ingreso');
    if (usos && tipo !== actual.tipo) throw new Error('No se puede cambiar el tipo: ya tiene movimientos');
    const icono = (b.icono || '').toString().trim().slice(0, 16) || null;
    const vals = [nombre, tipo, activa, color, icono];
    if (id) await pool.query('UPDATE categorias SET nombre=$1, tipo=$2, activa=$3, color=$4, icono=$5 WHERE id=$6', [...vals, id]);
    else await pool.query('INSERT INTO categorias (nombre, tipo, activa, color, icono) VALUES ($1,$2,$3,$4,$5)', vals);
  } else {
    const moneda = b.moneda;
    if (!['ARS', 'USD'].includes(moneda)) throw new Error('Elegí la moneda');
    if (usos && moneda !== actual.moneda) throw new Error('No se puede cambiar la moneda: ya tiene movimientos');
    const saldo = Number(String(b.saldo_inicial || 0).replace(',', '.'));
    if (!Number.isFinite(saldo)) throw new Error('Saldo inicial inválido');
    const vals = [nombre, moneda, activa, b.incluir_total !== false, saldo, color];
    if (id) await pool.query('UPDATE cuentas SET nombre=$1, moneda=$2, activa=$3, incluir_total=$4, saldo_inicial=$5, color=$6 WHERE id=$7', [...vals, id]);
    else await pool.query('INSERT INTO cuentas (nombre, moneda, activa, incluir_total, saldo_inicial, color) VALUES ($1,$2,$3,$4,$5,$6)', vals);
  }
  return { ok: true };
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);

  if (STATIC[parsedUrl.pathname]) {
    const [file, type] = STATIC[parsedUrl.pathname];
    return fs.readFile(path.join(__dirname, file), (err, content) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      res.end(content);
    });
  }

  if (parsedUrl.pathname === '/api/catalogos' && req.method === 'GET') {
    try {
      const cuentas = (await pool.query(`SELECT c.id, c.nombre, c.moneda, c.activa, c.incluir_total, c.saldo_inicial, c.color,
        (SELECT COUNT(*)::int FROM movimientos m WHERE m.cuenta_origen_id = c.id OR m.cuenta_destino_id = c.id) AS usos
        FROM cuentas c ORDER BY c.moneda, c.nombre`)).rows;
      const categorias = (await pool.query(`SELECT c.id, c.nombre, c.tipo, c.activa, c.color, c.icono,
        (SELECT COUNT(*)::int FROM movimientos m WHERE m.categoria_id = c.id) AS usos
        FROM categorias c ORDER BY c.tipo, c.id`)).rows;
      const todas = parsedUrl.query.todas === '1';
      return sendJson(res, 200, {
        cuentas: todas ? cuentas : cuentas.filter(c => c.activa),
        categorias: todas ? categorias : categorias.filter(c => c.activa)
      });
    } catch (err) { console.error(err); return sendJson(res, 500, { error: err.message }); }
  }

  const mAdm = parsedUrl.pathname.match(/^\/api\/(categorias|cuentas)(?:\/(\d+))?$/);
  if (mAdm && ['POST', 'PUT', 'DELETE'].includes(req.method)) {
    try {
      const id = mAdm[2] ? Number(mAdm[2]) : null;
      if ((req.method === 'POST') === Boolean(id)) return sendJson(res, 400, { error: 'Pedido inválido' });
      const body = req.method === 'DELETE' ? {} : await readBody(req);
      return sendJson(res, 200, await administrar(mAdm[1], req.method, id, body));
    } catch (err) {
      console.error(err);
      return sendJson(res, 400, { error: err.code === '23505' ? 'Ya existe una con ese nombre' : err.message });
    }
  }

  const mMov = parsedUrl.pathname.match(/^\/api\/movimientos(?:\/(\d+))?$/);
  if (mMov && ['POST', 'PUT', 'DELETE'].includes(req.method)) {
    try {
      const id = mMov[1] ? Number(mMov[1]) : null;
      if (req.method === 'DELETE') {
        if (!id) return sendJson(res, 400, { error: 'Falta el id' });
        const r = await pool.query('DELETE FROM movimientos WHERE id = $1', [id]);
        return sendJson(res, r.rowCount ? 200 : 404, r.rowCount ? { ok: true } : { error: 'No existe' });
      }
      const v = await validarMovimiento(await readBody(req));
      if (req.method === 'POST') {
        const r = await pool.query(
          `INSERT INTO movimientos (fecha, tipo, monto, moneda, cuenta_origen_id, cuenta_destino_id, categoria_id, descripcion, metodo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'App') RETURNING id`,
          [v.fecha, v.tipo, v.monto, v.moneda, v.origen, v.destino, v.categoria, v.descripcion]);
        return sendJson(res, 201, { ok: true, id: r.rows[0].id });
      }
      if (!id) return sendJson(res, 400, { error: 'Falta el id' });
      const r = await pool.query(
        `UPDATE movimientos SET fecha=$1, tipo=$2, monto=$3, moneda=$4, cuenta_origen_id=$5, cuenta_destino_id=$6, categoria_id=$7, descripcion=$8
         WHERE id=$9`,
        [v.fecha, v.tipo, v.monto, v.moneda, v.origen, v.destino, v.categoria, v.descripcion, id]);
      return sendJson(res, r.rowCount ? 200 : 404, r.rowCount ? { ok: true } : { error: 'No existe' });
    } catch (err) {
      console.error(err);
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (parsedUrl.pathname === '/' || parsedUrl.pathname === '/index.html') {
    fs.readFile(path.join(__dirname, 'index.html'), (err, content) => {
      if (err) {
        res.writeHead(500);
        return res.end('Error cargando index.html');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(content);
    });
    return;
  }

  // Cuotas de tarjeta que vienen el mes siguiente, según el detalle "n/total" de cada movimiento
  if (parsedUrl.pathname === '/api/cuotas') {
    try {
      const moneda = parsedUrl.query.moneda === 'USD' ? 'USD' : 'ARS';
      const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).slice(0, 7);
      const pedido = /^\d{4}-\d{2}$/.test(parsedUrl.query.periodo || '') ? parsedUrl.query.periodo : hoy;
      const mover = (p, n) => {
        const [a, m] = p.split('-').map(Number);
        return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
      };
      const delMes = async (p) => (await pool.query(`
        SELECT m.monto, m.descripcion, cu.nombre AS cuenta
        FROM movimientos m
        JOIN categorias c ON c.id = m.categoria_id
        JOIN cuentas cu ON cu.id = m.cuenta_origen_id
        WHERE c.nombre = 'Tarjeta' AND m.tipo = 'Gasto' AND m.moneda = $1 AND TO_CHAR(m.fecha, 'YYYY-MM') = $2
        ORDER BY m.monto DESC`, [moneda, p])).rows.map((r) => {
          const x = /(?:^|[^\d\/])(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})(?![\d\/])/i.exec(r.descripcion || '');
          if (!x) return null;
          const n = Number(x[1]), total = Number(x[2]);
          return n >= 1 && total >= 2 && n <= total ? { ...r, n, total } : null;
        }).filter(Boolean);

      let base = pedido;
      let filas = await delMes(base);
      // mes en curso sin el resumen cargado todavía: usar el anterior
      if (pedido === hoy && !filas.some((f) => f.n > 1)) {
        const previas = await delMes(mover(hoy, -1));
        if (previas.length) { base = mover(hoy, -1); filas = previas; }
      }
      const items = filas.filter((f) => f.n < f.total).map((f) => ({
        detalle: f.descripcion, cuenta: f.cuenta, monto: Number(f.monto), proxima: f.n + 1, total: f.total
      }));
      return sendJson(res, 200, { base, mes: mover(base, 1), items, suma: items.reduce((a, x) => a + x.monto, 0) });
    } catch (err) {
      console.error(err);
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (parsedUrl.pathname === '/api/stats') {
    try {
      const moneda = parsedUrl.query.moneda === 'USD' ? 'USD' : 'ARS';
      const periodo = parsedUrl.query.periodo || 'CURRENT';

      const periodosRes = await pool.query(`
        SELECT DISTINCT TO_CHAR(fecha, 'YYYY-MM') AS periodo
        FROM movimientos
        ORDER BY periodo DESC
      `);
      const mesActual = new Date().toLocaleDateString('sv-SE', {
        timeZone: 'America/Argentina/Buenos_Aires'
      }).slice(0, 7);

      const periodosSet = new Set([mesActual, ...periodosRes.rows.map(r => r.periodo)]);
      const periodos = Array.from(periodosSet).sort().reverse();
      const periodoActivo = periodo === 'CURRENT' ? mesActual : periodo;

      const saldosRes = await pool.query(`
        SELECT v.*, c.incluir_total
        FROM vista_saldos_cuentas v
        LEFT JOIN cuentas c ON c.id = v.id
        ORDER BY v.moneda, 1
      `);

      const isAll = periodoActivo === 'ALL';
      const params = isAll ? [moneda] : [moneda, periodoActivo];
      const filtroPeriodo = isAll ? '' : `AND TO_CHAR(m.fecha, 'YYYY-MM') = $2`;

      const kpisRes = await pool.query(`
        SELECT
          COALESCE(SUM(CASE WHEN tipo = 'Ingreso' THEN monto ELSE 0 END), 0)::numeric AS ingresos,
          COALESCE(SUM(CASE WHEN tipo = 'Gasto' THEN monto ELSE 0 END), 0)::numeric AS gastos,
          COUNT(*)::int AS cantidad
        FROM movimientos m
        WHERE m.moneda = $1
          AND m.tipo IN ('Ingreso', 'Gasto')
          ${filtroPeriodo}
      `, params);

      const catRes = await pool.query(`
        SELECT
          m.tipo,
          COALESCE(c.nombre, 'Sin categoría') AS categoria,
          SUM(m.monto)::numeric AS total,
          COUNT(*)::int AS cantidad
        FROM movimientos m
        LEFT JOIN categorias c ON m.categoria_id = c.id
        WHERE m.moneda = $1
          AND m.tipo IN ('Ingreso', 'Gasto')
          ${filtroPeriodo}
        GROUP BY m.tipo, c.nombre
        ORDER BY m.tipo, total DESC
      `, params);

      // Selector de año del gráfico mensual: sin año (o sin datos ese año) muestra los últimos 12 meses
      const anios = (await pool.query(`
        SELECT DISTINCT TO_CHAR(fecha, 'YYYY') AS anio
        FROM movimientos
        WHERE moneda = $1 AND tipo IN ('Ingreso', 'Gasto')
        ORDER BY 1 DESC
      `, [moneda])).rows.map(r => r.anio);
      const anioEvo = anios.includes(parsedUrl.query.anio) ? parsedUrl.query.anio : null;

      const evoMensualRes = await pool.query(`
        SELECT
          TO_CHAR(fecha, 'YYYY-MM') AS periodo,
          COALESCE(SUM(CASE WHEN tipo = 'Ingreso' THEN monto ELSE 0 END), 0)::numeric AS ingresos,
          COALESCE(SUM(CASE WHEN tipo = 'Gasto' THEN monto ELSE 0 END), 0)::numeric AS gastos
        FROM movimientos
        WHERE moneda = $1
          AND tipo IN ('Ingreso', 'Gasto')
          ${anioEvo ? `AND TO_CHAR(fecha, 'YYYY') = $2` : ''}
        GROUP BY 1
        ORDER BY 1 DESC
        LIMIT 12
      `, anioEvo ? [moneda, anioEvo] : [moneda]);

      let evolucionMensual = evoMensualRes.rows.reverse();
      if (anioEvo) {
        const porMes = new Map(evolucionMensual.map(e => [e.periodo, e]));
        evolucionMensual = Array.from({ length: 12 }, (_, i) => {
          const p = `${anioEvo}-${String(i + 1).padStart(2, '0')}`;
          return porMes.get(p) || { periodo: p, ingresos: 0, gastos: 0 };
        });
      }

      let evoDiaria = [];
      if (!isAll) {
        const diariaRes = await pool.query(`
          SELECT
            EXTRACT(DAY FROM fecha)::int AS dia,
            COALESCE(SUM(CASE WHEN tipo = 'Gasto' THEN monto ELSE 0 END), 0)::numeric AS gasto
          FROM movimientos m
          WHERE m.moneda = $1
            AND TO_CHAR(m.fecha, 'YYYY-MM') = $2
          GROUP BY 1
          ORDER BY 1 ASC
        `, params);
        evoDiaria = diariaRes.rows;
      }

      // saldo previo: saldo de cada cuenta justo antes del movimiento (desde fecha_corte)
      const movsRes = await pool.query(`
        WITH efectos AS (
          SELECT id, fecha, cuenta_origen_id AS cuenta_id,
                 CASE WHEN tipo = 'Ingreso' THEN monto ELSE -monto END AS efecto
          FROM movimientos
          UNION ALL
          SELECT id, fecha, cuenta_destino_id, monto
          FROM movimientos
          WHERE tipo = 'Transferencia'
        ),
        previos AS (
          SELECT e.id, e.cuenta_id,
                 c.saldo_inicial + COALESCE(SUM(e.efecto) OVER (
                   PARTITION BY e.cuenta_id ORDER BY e.fecha, e.id
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                 ), 0) AS saldo_previo
          FROM efectos e
          JOIN cuentas c ON c.id = e.cuenta_id
          WHERE e.fecha >= c.fecha_corte
        )
        SELECT
          m.id,
          TO_CHAR(m.fecha, 'YYYY-MM-DD') AS fecha,
          m.tipo,
          m.monto::numeric AS monto,
          m.moneda,
          co.nombre AS cuenta_origen,
          cd.nombre AS cuenta_destino,
          co.moneda AS moneda_origen,
          cd.moneda AS moneda_destino,
          po.saldo_previo AS saldo_previo_origen,
          pd.saldo_previo AS saldo_previo_destino,
          cat.nombre AS categoria,
          m.descripcion,
          m.metodo,
          m.cuenta_origen_id,
          m.cuenta_destino_id,
          m.categoria_id
        FROM movimientos m
        JOIN cuentas co ON m.cuenta_origen_id = co.id
        LEFT JOIN cuentas cd ON m.cuenta_destino_id = cd.id
        LEFT JOIN categorias cat ON m.categoria_id = cat.id
        LEFT JOIN previos po ON po.id = m.id AND po.cuenta_id = m.cuenta_origen_id
        LEFT JOIN previos pd ON pd.id = m.id AND pd.cuenta_id = m.cuenta_destino_id
        WHERE m.moneda = $1
          ${filtroPeriodo}
        ORDER BY m.fecha DESC, m.id DESC
        LIMIT 250
      `, params);

      sendJson(res, 200, {
        periodoActivo,
        periodos,
        moneda,
        saldos: saldosRes.rows,
        kpis: kpisRes.rows[0],
        categorias: catRes.rows,
        evolucionMensual,
        anios,
        anioEvo,
        evolucionDiaria: evoDiaria,
        movimientos: movsRes.rows
      });
    } catch (err) {
      console.error(err);
      sendJson(res, 500, { error: err.message });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

const PORT = 8090;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Dashboard Finanzas activo en puerto ${PORT}`);
});
