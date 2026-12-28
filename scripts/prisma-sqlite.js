#!/usr/bin/env node
// Gera prisma/dev/schema.prisma (SQLite) a partir de prisma/schema.prisma (Postgres),
// trocando só o bloco datasource. Assim o schema principal nunca precisa ser editado
// para rodar localmente. Uso: npm run db:local / npm run dev:local
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const src = path.join(root, 'prisma', 'schema.prisma')
const outDir = path.join(root, 'prisma', 'dev')
const out = path.join(outDir, 'schema.prisma')

const schema = fs.readFileSync(src, 'utf8')
const datasource = /datasource\s+db\s*\{[^}]*\}/
if (!datasource.test(schema)) {
  console.error('prisma-sqlite: bloco "datasource db" não encontrado em prisma/schema.prisma')
  process.exit(1)
}
if (/@db\./.test(schema)) {
  console.error('prisma-sqlite: o schema usa atributos @db.* do Postgres, que o SQLite não aceita')
  process.exit(1)
}

// O caminho é relativo a prisma/dev/: reaproveita o banco local em prisma/dev.db
const sqlite = 'datasource db {\n  provider = "sqlite"\n  url      = "file:../dev.db"\n}'
const header = '// GERADO por scripts/prisma-sqlite.js a partir de prisma/schema.prisma. Não edite.\n\n'

fs.mkdirSync(outDir, { recursive: true })
fs.writeFileSync(out, header + schema.replace(datasource, sqlite))
console.log('prisma-sqlite: gerado prisma/dev/schema.prisma (SQLite, prisma/dev.db)')
