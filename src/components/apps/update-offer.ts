/**
 * A catalog app's update, as its page, its card in the library and its source panel offer it
 * (docs/personal-apps.md "Updates").
 */
import { versionLabel } from '@/lib/apps/version-label';

/** What an offer needs from the app's entry in the catalog listing (`appBuilds.catalog`). */
export interface CatalogListing {
  name: string;
  version: string;
  updateAvailable: boolean;
  renamedFrom: string | null;
}

export interface UpdateOffer {
  version: string;
  /** What it updates to, as Update to says it: the version, after the new name when the catalog renamed the app. */
  label: string;
}

/**
 * The update the catalog offers an app, or null when there's none.
 *
 * The listing says whether there is one, but it's read seldom (once a minute at most), so an
 * update that just switched over would still be offered until it's read again. The app's own
 * record (`appBuilds.get` or `appBuilds.list`, which refresh while a job runs) says which version
 * runs, and Ri records the new one before the job ends. Judged against that, the offer goes as soon
 * as the app's record shows the new version, without a reload.
 */
export function catalogUpdateOffer(listing: CatalogListing | null | undefined, installedVersion: string | null | undefined): UpdateOffer | null {
  if (!listing?.updateAvailable || !installedVersion) return null;
  if (!listing.renamedFrom && installedVersion === listing.version) return null;
  return { version: listing.version, label: `${listing.renamedFrom ? `${listing.name} ` : ''}${versionLabel(listing.version)}` };
}
