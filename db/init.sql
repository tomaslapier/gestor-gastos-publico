CREATE TABLE cuentas (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(80) NOT NULL UNIQUE,
    moneda VARCHAR(3) NOT NULL CHECK (moneda IN ('ARS', 'USD')),
    incluir_total BOOLEAN NOT NULL DEFAULT TRUE,
    saldo_inicial NUMERIC(14, 2) NOT NULL DEFAULT 0,
    activa BOOLEAN NOT NULL DEFAULT TRUE,
    fecha_corte DATE,              -- el saldo cuenta los movimientos desde esta fecha
    color VARCHAR(9)
);

CREATE TABLE categorias (
    id SERIAL PRIMARY KEY,
    nombre VARCHAR(80) NOT NULL,
    tipo VARCHAR(15) NOT NULL CHECK (tipo IN ('Gasto', 'Ingreso')),
    activa BOOLEAN NOT NULL DEFAULT TRUE,
    color VARCHAR(9),
    icono VARCHAR(16),
    UNIQUE (nombre, tipo)
);

CREATE TABLE movimientos (
    id SERIAL PRIMARY KEY,
    fecha DATE NOT NULL DEFAULT CURRENT_DATE,
    tipo VARCHAR(15) NOT NULL CHECK (tipo IN ('Gasto', 'Ingreso', 'Transferencia')),
    monto NUMERIC(14, 2) NOT NULL CHECK (monto > 0),
    moneda VARCHAR(3) NOT NULL CHECK (moneda IN ('ARS', 'USD')),
    cuenta_origen_id INT NOT NULL REFERENCES cuentas(id) ON DELETE RESTRICT,
    cuenta_destino_id INT REFERENCES cuentas(id) ON DELETE RESTRICT,
    categoria_id INT REFERENCES categorias(id) ON DELETE RESTRICT,
    descripcion TEXT,
    metodo VARCHAR(30) NOT NULL DEFAULT 'Bot',
    creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (tipo = 'Transferencia' AND cuenta_destino_id IS NOT NULL AND cuenta_origen_id <> cuenta_destino_id)
        OR (tipo IN ('Gasto', 'Ingreso') AND cuenta_destino_id IS NULL AND categoria_id IS NOT NULL)
    )
);

CREATE INDEX idx_movimientos_fecha ON movimientos(fecha DESC);
CREATE INDEX idx_movimientos_tipo ON movimientos(tipo);

CREATE VIEW vista_saldos_cuentas AS
SELECT
    c.id, c.nombre AS cuenta, c.moneda, c.incluir_total, c.saldo_inicial,
    c.saldo_inicial + COALESCE((
        SELECT COALESCE(SUM(m.monto) FILTER (WHERE m.tipo = 'Ingreso' AND m.cuenta_origen_id = c.id), 0)
             - COALESCE(SUM(m.monto) FILTER (WHERE m.tipo = 'Gasto' AND m.cuenta_origen_id = c.id), 0)
             + COALESCE(SUM(m.monto) FILTER (WHERE m.tipo = 'Transferencia' AND m.cuenta_destino_id = c.id), 0)
             - COALESCE(SUM(m.monto) FILTER (WHERE m.tipo = 'Transferencia' AND m.cuenta_origen_id = c.id), 0)
        FROM movimientos m
        WHERE c.fecha_corte IS NULL OR m.fecha >= c.fecha_corte
    ), 0) AS saldo_actual
FROM cuentas c
WHERE c.activa = TRUE
ORDER BY c.id;

-- Datos de ejemplo: cambialos desde la app (Ajustes).
INSERT INTO cuentas (nombre, moneda, incluir_total) VALUES
('Efectivo', 'ARS', TRUE),
('Banco', 'ARS', TRUE),
('Mercado Pago', 'ARS', TRUE),
('Dólares', 'USD', FALSE);

INSERT INTO categorias (nombre, tipo) VALUES
('Alimentación', 'Gasto'), ('Servicios', 'Gasto'), ('Ocio', 'Gasto'), ('Hogar', 'Gasto'),
('Regalos', 'Gasto'), ('Salidas', 'Gasto'), ('Mascotas', 'Gasto'), ('Salud', 'Gasto'),
('Transporte', 'Gasto'), ('Ropa', 'Gasto'), ('Tarjeta', 'Gasto'), ('Impuestos', 'Gasto'),
('Educación', 'Gasto'), ('Viaje', 'Gasto'), ('Otros', 'Gasto'), ('Sin identificar', 'Gasto'),
('Salario', 'Ingreso'), ('Regalo', 'Ingreso'), ('Interés', 'Ingreso'), ('Venta', 'Ingreso'),
('Trabajo extra', 'Ingreso'), ('Otros', 'Ingreso');
