import { Outlet } from "react-router";

/**
 * The estimates section layout. The list is the index child and the editor is
 * the dynamic child, so both share the authenticated shell without repeating
 * a guard here: the leading underscore inherits the _app middleware.
 */
export default function EstimatesLayout() {
  return <Outlet />;
}
