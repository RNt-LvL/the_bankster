import { db } from "sdk";

export default async function () {
  const organizations = await db.get("SELECT count(*) AS total FROM organizations");
  const customers = await db.get("SELECT count(*) AS total FROM business_customers");
  const invoices = await db.get("SELECT count(*) AS total FROM business_invoices");
  const observations = await db.get("SELECT count(*) AS total FROM asset_chain_observations");
  const markers = await db.all("SELECT status, count(*) AS total FROM bankster_migration_runs GROUP BY status ORDER BY status");
  const completed = Number(markers.find((row) => row.status === "complete")?.total ?? 0);
  const importing = Number(markers.find((row) => row.status === "importing")?.total ?? 0);
  const failed = Number(markers.find((row) => row.status === "failed")?.total ?? 0);
  return {
    ok: true,
    localOrganizations: Number(organizations?.total ?? 0),
    completedImports: completed,
    importsInProgress: importing,
    failedImports: failed,
    localCustomers: Number(customers?.total ?? 0),
    localInvoices: Number(invoices?.total ?? 0),
    localTONObservations: Number(observations?.total ?? 0),
    importRequired: Number(organizations?.total ?? 0) > completed
  };
}
