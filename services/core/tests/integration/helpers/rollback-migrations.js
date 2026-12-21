/** Roll back through a named migration in a disposable test database. @param {import("knex").Knex} db @param {string} first */
export async function rollBackThrough(db, first) {
  const [completed] = await db.migrate.list();
  const names = completed.map(({ name }) => name);
  const index = names.indexOf(first);
  if (index < 0) throw new Error(`Expected applied migration ${first}`);
  for (const name of names.slice(index).reverse()) await db.migrate.down({ name });
}
