import { notifications, notificationsStore } from "@mantine/notifications";
import { beforeEach, describe, expect, it } from "vitest";

import { dismiss, notify } from "../../app/lib/utils/notifications";

/**
 * The toast helper owns three decisions the routes must not repeat: the type
 * sets the colour, role and lifetime; only one toast is on screen at a time;
 * and the caller gets an id it can use to hide the toast when its state goes
 * away.
 */

function visible() {
  return notificationsStore.getState().notifications;
}

describe("notify", () => {
  beforeEach(() => {
    notifications.clean();
  });

  it("lets the type own the colour, role and lifetime", () => {
    notify({ type: "error", message: "Nope" });

    expect(visible()).toHaveLength(1);
    expect(visible()[0]).toMatchObject({
      message: "Nope",
      color: "red",
      role: "alert",
      autoClose: false,
    });
  });

  it("replaces the previous toast instead of stacking a second one", () => {
    notify({ type: "success", message: "First" });
    notify({ type: "success", message: "Second" });

    expect(visible()).toHaveLength(1);
    expect(visible()[0]?.message).toBe("Second");
  });

  it("keeps both toasts when exclusivity is turned off", () => {
    notify({ type: "info", message: "First", exclusive: false });
    notify({ type: "info", message: "Second", exclusive: false });

    expect(visible()).toHaveLength(2);
  });

  it("hides the toast whose id it returned", () => {
    const id = notify({ type: "success", message: "Saved" });
    dismiss(id);

    expect(visible()).toHaveLength(0);
  });
});
