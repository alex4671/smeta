/**
 * Keeps the Android wrapper icons identical to the PWA icons.
 *
 * The wrapper must not ship a second, drifting logo. Run this after changing
 * public/icons and commit the copies it writes.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const copies = [
  {
    from: "public/icons/icon-512.png",
    to: "mobile/android/app/src/main/res/drawable-nodpi/ic_launcher.png",
  },
  {
    from: "public/icons/icon-512.png",
    to: "mobile/android/app/src/main/res/drawable-nodpi/splash.png",
  },
];

for (const { from, to } of copies) {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  console.log(from + " -> " + to);
}
