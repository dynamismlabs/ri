/**
 * Catalog apps that were renamed: an old catalog id and the id that replaced it (docs/personal-apps.md
 * "Renamed apps"). An installed app under an old id is offered its update as a move to the new one:
 * Ri adds the new app, uninstalls the old one (keeping its folder and data), and the kit moves the
 * data to the new id when it installs (the app's `formerIds`).
 *
 * Kept in Ri's code rather than in the catalog, since a Ri released before this reads the catalog
 * strictly and would refuse a feed with a field it doesn't know.
 */
export const CATALOG_RENAMES: Readonly<Record<string, string>> = {
  people: 'crm',
};

/** The catalog id an app added under `id` goes by now, following renames. */
export function currentCatalogId(id: string, renames: Readonly<Record<string, string>> = CATALOG_RENAMES): string {
  const seen = new Set<string>();
  let current = id;
  while (renames[current] && !seen.has(current)) { seen.add(current); current = renames[current]; }
  return current;
}
