-- =============================================
-- SICAT — Base de datos
-- PostgreSQL
-- =============================================

-- ============================
-- TIPOS ENUM
-- ============================
CREATE TYPE estado_factura_t   AS ENUM ('PENDIENTE', 'PAGADO', 'PAGO_PARCIAL', 'CANCELADO');
CREATE TYPE tipo_pago_t        AS ENUM ('Contado', 'Credito', 'Transferencia', 'Cheque');
CREATE TYPE tipo_categoria_t   AS ENUM ('equipo', 'insumo', 'accesorio');
CREATE TYPE estado_ticket_t    AS ENUM ('PENDIENTE', 'EN_PROCESO', 'SOLUCIONADO');
CREATE TYPE metodo_pago_t      AS ENUM ('PUE', 'PPD');
CREATE TYPE uso_cfdi_t         AS ENUM (
    'G01', 'G02', 'G03',
    'I01', 'I02', 'I03', 'I04', 'I05', 'I06', 'I07', 'I08',
    'D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08', 'D09', 'D10',
    'P01', 'CP01', 'CN01', 'S01'
);
CREATE TYPE estatus_asig_t     AS ENUM ('ACTIVO', 'DEVUELTO');
CREATE TYPE estatus_pedido_t   AS ENUM ('PENDIENTE', 'ENTREGADO', 'CANCELADO');
CREATE TYPE rol_t              AS ENUM ('admin', 'gerente', 'usuario');
CREATE TYPE estatus_empleado_t AS ENUM ('activo', 'inactivo', 'suspendido');

-- ============================
-- TABLAS
-- ============================

CREATE TABLE EMPRESA (
    id_empresa SERIAL PRIMARY KEY,
    nombre     VARCHAR(120) NOT NULL,
    rfc        CHAR(13),
    direccion  VARCHAR(255),
    activa     BOOLEAN DEFAULT TRUE
);

CREATE TABLE DEPARTAMENTO (
    id_departamento SERIAL PRIMARY KEY,
    id_empresa      INT NOT NULL,
    nombre          VARCHAR(100) NOT NULL,
    CONSTRAINT fk_empresaDP FOREIGN KEY (id_empresa)
        REFERENCES EMPRESA(id_empresa)
);

CREATE TABLE CATEGORIA (
    id_categoria SERIAL PRIMARY KEY,
    nombre       VARCHAR(80),
    descripcion  VARCHAR(255),
    tipo         tipo_categoria_t
);

CREATE TABLE PRODUCTO (
    id_producto  SERIAL PRIMARY KEY,
    id_categoria INT NOT NULL,
    nombre       VARCHAR(150) NOT NULL,
    marca        VARCHAR(80),
    modelo       VARCHAR(80),
    CONSTRAINT fk_categoriaP FOREIGN KEY (id_categoria)
        REFERENCES CATEGORIA(id_categoria)
);

CREATE TABLE PROVEEDOR (
    id_proveedor SERIAL PRIMARY KEY,
    nombre       VARCHAR(120) NOT NULL,
    telefono     CHAR(10),
    email        VARCHAR(254) UNIQUE,
    tipo_pago    tipo_pago_t
);

CREATE TABLE USUARIOS (
    id_usuario       SERIAL PRIMARY KEY,
    id_departamento  INT,
    nombre           VARCHAR(120) NOT NULL,
    correo           VARCHAR(254) UNIQUE NOT NULL,
    contrasena       VARCHAR(255) NOT NULL,
    rol              rol_t DEFAULT 'usuario',
    estatus_empleado estatus_empleado_t DEFAULT 'activo',
    CONSTRAINT fk_departamentoU FOREIGN KEY (id_departamento)
        REFERENCES DEPARTAMENTO(id_departamento)
);

CREATE TABLE COMPRA (
    id_compra    SERIAL PRIMARY KEY,
    id_proveedor INT,
    id_empresa   INT,
    fecha_compra DATE NOT NULL DEFAULT CURRENT_DATE,
    total        NUMERIC(10,2),
    CONSTRAINT fk_proveedorC FOREIGN KEY (id_proveedor)
        REFERENCES PROVEEDOR(id_proveedor),
    CONSTRAINT fk_empresaC FOREIGN KEY (id_empresa)
        REFERENCES EMPRESA(id_empresa)
);

CREATE TABLE DETALLE_COMPRA (
    id_compra       INT NOT NULL,
    id_producto     INT NOT NULL,
    cantidad        INT NOT NULL,
    precio_unitario NUMERIC(10,2) NOT NULL,
    id_departamento INT,
    recibidos       SMALLINT,
    CONSTRAINT fk_compraD FOREIGN KEY (id_compra)
        REFERENCES COMPRA(id_compra),
    CONSTRAINT fk_productoD FOREIGN KEY (id_producto)
        REFERENCES PRODUCTO(id_producto),
    CONSTRAINT fk_departamentoD FOREIGN KEY (id_departamento)
        REFERENCES DEPARTAMENTO(id_departamento)
);

CREATE TABLE CODIGO_PAGO (
    codigo_pago TEXT PRIMARY KEY,
    descripcion TEXT NOT NULL UNIQUE
);

CREATE TABLE FACTURA (
    id_factura             SERIAL PRIMARY KEY,
    id_compra              INT REFERENCES COMPRA(id_compra) ON DELETE SET NULL,
    tipo_comprobante       CHAR(1) NOT NULL DEFAULT 'I' CHECK (tipo_comprobante IN ('I', 'E')),
    id_factura_relacionada INT REFERENCES FACTURA(id_factura) ON DELETE SET NULL,
    uuid_fiscal            UUID NOT NULL UNIQUE,
    uuid_sustituye         UUID,
    motivo_cancelacion     VARCHAR(2) CHECK (motivo_cancelacion IS NULL OR motivo_cancelacion IN ('01', '02', '03', '04')),
    folio                  VARCHAR(50),
    rfc_emisor             CHAR(13),
    rfc_receptor           CHAR(13),
    fecha_emision          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    moneda                 CHAR(3) NOT NULL DEFAULT 'MXN',
    tipo_cambio            NUMERIC(12,6) NOT NULL DEFAULT 1 CHECK (tipo_cambio > 0),
    monto_subtotal         NUMERIC(12,2) NOT NULL DEFAULT 0,
    monto_descuento        NUMERIC(12,2) NOT NULL DEFAULT 0,
    monto_iva              NUMERIC(12,2) NOT NULL DEFAULT 0,
    monto_ieps             NUMERIC(12,2) NOT NULL DEFAULT 0,
    monto_retenciones      NUMERIC(12,2) NOT NULL DEFAULT 0,
    monto_total            NUMERIC(12,2) NOT NULL CHECK (monto_total >= 0),
    metodo_pago            metodo_pago_t NOT NULL DEFAULT 'PUE',
    forma_pago             VARCHAR(10),
    uso_cfdi               uso_cfdi_t NOT NULL DEFAULT 'G01',
    archivo_url            TEXT,
    archivo_xml_url        TEXT,
    estado                 estado_factura_t NOT NULL DEFAULT 'PENDIENTE',
    creado_en              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE COMPLEMENTO_PAGO (
    id_complemento   SERIAL PRIMARY KEY,
    uuid_complemento UUID UNIQUE,
    uuid_sustituye   UUID,
    folio            VARCHAR(50),
    fecha_emision    TIMESTAMPTZ,
    fecha_pago       TIMESTAMPTZ NOT NULL,
    fecha_limite_rep DATE NOT NULL,
    codigo_pago      TEXT REFERENCES CODIGO_PAGO(codigo_pago),
    forma_pago       VARCHAR(100),
    moneda_pago      CHAR(3) NOT NULL DEFAULT 'MXN',
    tipo_cambio_pago NUMERIC(12,6) NOT NULL DEFAULT 1 CHECK (tipo_cambio_pago > 0),
    monto_total      NUMERIC(12,2) NOT NULL CHECK (monto_total > 0),
    estatus_rep      VARCHAR(15) NOT NULL DEFAULT 'TIMBRADO' CHECK (estatus_rep IN ('PENDIENTE_REP', 'TIMBRADO', 'CANCELADO')),
    url_pdf          TEXT,
    url_xml          TEXT,
    creado_en        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE COMPLEMENTO_DOCTO (
    id_docto        SERIAL PRIMARY KEY,
    id_complemento  INT NOT NULL REFERENCES COMPLEMENTO_PAGO(id_complemento) ON DELETE CASCADE,
    id_factura      INT NOT NULL REFERENCES FACTURA(id_factura) ON DELETE CASCADE,
    num_parcialidad INT NOT NULL CHECK (num_parcialidad >= 1),
    moneda_dr       CHAR(3) NOT NULL DEFAULT 'MXN',
    equivalencia_dr NUMERIC(12,6) NOT NULL DEFAULT 1 CHECK (equivalencia_dr > 0),
    objeto_imp_dr   VARCHAR(4) NOT NULL DEFAULT '02',
    saldo_anterior  NUMERIC(12,2) NOT NULL CHECK (saldo_anterior >= 0),
    monto_pago      NUMERIC(12,2) NOT NULL CHECK (monto_pago > 0),
    saldo_insoluto  NUMERIC(12,2) NOT NULL CHECK (saldo_insoluto >= 0),
    CONSTRAINT uq_complemento_docto_comp_fact UNIQUE (id_complemento, id_factura)
);

CREATE TABLE INVENTARIO (
    id_inventario       SERIAL PRIMARY KEY,
    id_producto         INT,
    id_departamento     INT,
    cantidad_disponible INT DEFAULT 0,
    cantidad_minima     INT DEFAULT 1,
    CONSTRAINT fk_productoIN FOREIGN KEY (id_producto)
        REFERENCES PRODUCTO(id_producto),
    CONSTRAINT fk_departamentoIN FOREIGN KEY (id_departamento)
        REFERENCES DEPARTAMENTO(id_departamento),
    CONSTRAINT uq_inventario_producto_departamento UNIQUE (id_producto, id_departamento)
);

CREATE TABLE PEDIDO_MATERIAL (
    id_pedido            SERIAL PRIMARY KEY,
    id_departamento      INT,
    id_producto          INT,
    stock_actual         INT NOT NULL,
    stock_deseado        INT NOT NULL,
    urgente              BOOLEAN DEFAULT FALSE,
    fecha_solicitud      DATE DEFAULT CURRENT_DATE,
    estatus              estatus_pedido_t DEFAULT 'PENDIENTE',
    descripcion_material TEXT,
    cantidad_solicitada  INT NOT NULL DEFAULT 1,
    id_usuario           INT,
    CONSTRAINT fk_departamentoPM FOREIGN KEY (id_departamento)
        REFERENCES DEPARTAMENTO(id_departamento),
    CONSTRAINT fk_productoPM FOREIGN KEY (id_producto)
        REFERENCES PRODUCTO(id_producto),
    CONSTRAINT fk_usuarioPM FOREIGN KEY (id_usuario)
        REFERENCES USUARIOS(id_usuario)
);

CREATE TABLE ASIGNACION (
    id_asignacion    SERIAL PRIMARY KEY,
    id_inventario    INT,
    id_departamento  INT,
    fecha_asignacion DATE NOT NULL DEFAULT CURRENT_DATE,
    fecha_devolucion DATE,
    condicion        VARCHAR(40),
    estatus          estatus_asig_t DEFAULT 'ACTIVO',
    id_pedido        INT,
    cantidad         INT NOT NULL DEFAULT 1,
    es_devolvible    BOOLEAN NOT NULL DEFAULT FALSE,
    CONSTRAINT fk_inventarioAS FOREIGN KEY (id_inventario)
        REFERENCES INVENTARIO(id_inventario),
    CONSTRAINT fk_departamentoAS FOREIGN KEY (id_departamento)
        REFERENCES DEPARTAMENTO(id_departamento),
    CONSTRAINT fk_pedidoAS FOREIGN KEY (id_pedido)
        REFERENCES PEDIDO_MATERIAL(id_pedido)
);

CREATE TABLE TICKETS (
    id_ticket       SERIAL PRIMARY KEY,
    id_departamento INT,
    fecha_creacion  DATE NOT NULL DEFAULT CURRENT_DATE,
    fecha_solucion  DATE,
    descripcion     TEXT,
    estado          estado_ticket_t DEFAULT 'PENDIENTE',
    urgente         BOOLEAN,
    id_usuario      INT,
    fecha_limite    DATE,
    CONSTRAINT fk_departamentoT FOREIGN KEY (id_departamento)
        REFERENCES DEPARTAMENTO(id_departamento),
    CONSTRAINT fk_usuarioT FOREIGN KEY (id_usuario)
        REFERENCES USUARIOS(id_usuario)
);

CREATE TABLE SESIONES (
    token_hash    TEXT PRIMARY KEY,
    id_usuario    INT NOT NULL,
    ip            VARCHAR(64),
    user_agent    TEXT,
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ultimo_uso_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expira_en     TIMESTAMPTZ NOT NULL,
    revocada_en   TIMESTAMPTZ,
    CONSTRAINT fk_usuarioS FOREIGN KEY (id_usuario)
        REFERENCES USUARIOS(id_usuario) ON DELETE CASCADE
);

CREATE TABLE NOTIFICACION_CORREO (
    id_notificacion SERIAL PRIMARY KEY,
    id_usuario      INT,
    correo          VARCHAR(254),
    nombre          VARCHAR(120),
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_usuarioNC FOREIGN KEY (id_usuario)
        REFERENCES USUARIOS(id_usuario) ON DELETE CASCADE,
    CONSTRAINT chk_notificacion_correo_origen CHECK (
        (id_usuario IS NOT NULL AND correo IS NULL)
        OR (id_usuario IS NULL AND correo IS NOT NULL AND length(btrim(correo)) > 0)
    )
);

CREATE TABLE DISPOSITIVOS_PUSH (
    id_dispositivo SERIAL PRIMARY KEY,
    id_usuario     INT NOT NULL,
    fcm_token      TEXT NOT NULL UNIQUE,
    plataforma     VARCHAR(20) NOT NULL DEFAULT 'android',
    creado_en      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_usuarioDP FOREIGN KEY (id_usuario)
        REFERENCES USUARIOS(id_usuario) ON DELETE CASCADE
);

-- ============================
-- ÍNDICES DE RENDIMIENTO
-- ============================

CREATE INDEX idx_detalle_compra_id_compra   ON DETALLE_COMPRA (id_compra);
CREATE INDEX idx_detalle_compra_id_producto ON DETALLE_COMPRA (id_producto);
CREATE INDEX idx_factura_id_compra          ON FACTURA (id_compra);
CREATE INDEX idx_factura_folio              ON FACTURA (folio);
CREATE INDEX idx_factura_relacionada        ON FACTURA (id_factura_relacionada);
CREATE INDEX idx_factura_estado_metodo      ON FACTURA (estado, metodo_pago);
CREATE INDEX idx_complemento_pago_estatus_limite ON COMPLEMENTO_PAGO (estatus_rep, fecha_limite_rep);
CREATE INDEX idx_complemento_docto_factura       ON COMPLEMENTO_DOCTO (id_factura);
CREATE INDEX idx_complemento_docto_complemento   ON COMPLEMENTO_DOCTO (id_complemento);
CREATE INDEX idx_pedido_material_id_usuario ON PEDIDO_MATERIAL (id_usuario);
CREATE INDEX idx_asignacion_id_departamento ON ASIGNACION (id_departamento);
CREATE INDEX idx_sesiones_usuario_activa    ON SESIONES (id_usuario) WHERE revocada_en IS NULL;
CREATE INDEX idx_sesiones_expira            ON SESIONES (expira_en);
CREATE UNIQUE INDEX uq_notificacion_correo_usuario ON NOTIFICACION_CORREO (id_usuario) WHERE id_usuario IS NOT NULL;
CREATE UNIQUE INDEX uq_notificacion_correo_externo ON NOTIFICACION_CORREO (LOWER(correo)) WHERE id_usuario IS NULL;
CREATE INDEX idx_dispositivos_push_id_usuario      ON DISPOSITIVOS_PUSH (id_usuario);
