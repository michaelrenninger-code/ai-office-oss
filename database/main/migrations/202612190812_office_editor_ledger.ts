import { defineMigration, type MigrationDefinition } from "@nocobase/db";
const migration: MigrationDefinition = defineMigration({
  name: "202612190812_office_editor_ledger",
  async up({ builder }) {
    await builder.createCollection("officeEditorLedger", (c) => {
      c.string("stream", { length: 64 }).notNull();
      c.integer("revision", { nullable: false });
      c.string("kind", { length: 24 }).notNull();
      c.string("createdAt", { length: 32 }).notNull();
      c.json("entry").notNull();
      c.primary(["stream", "revision"], { name: "pk_office_editor_ledger" });
    });
  },
  async down({ builder }) {
    await builder.dropCollection("officeEditorLedger");
  },
});
export default migration;
