import { describe, expect, it } from "vitest";
import { isEventStaff } from "./staff-access.js";

const settings = { staffRoleIds: ["staff"], adminRoleIds: ["admin"] };

describe("isEventStaff", () => {
  it("refuses a member with no roles (live test 2026-12-05)", () => {
    expect(
      isEventStaff({ memberRoleIds: [], canManageServer: false, settings }),
    ).toBe(false);
  });

  it("refuses a member whose roles are not staff or admin", () => {
    expect(
      isEventStaff({
        memberRoleIds: ["player"],
        canManageServer: false,
        settings,
      }),
    ).toBe(false);
  });

  it("allows a configured staff or admin role", () => {
    expect(
      isEventStaff({
        memberRoleIds: ["staff"],
        canManageServer: false,
        settings,
      }),
    ).toBe(true);
    expect(
      isEventStaff({
        memberRoleIds: ["x", "admin"],
        canManageServer: false,
        settings,
      }),
    ).toBe(true);
  });

  it("always allows Manage Server", () => {
    expect(
      isEventStaff({ memberRoleIds: [], canManageServer: true, settings }),
    ).toBe(true);
  });

  it("is closed when no roles are configured, except for Manage Server", () => {
    const empty = { staffRoleIds: [], adminRoleIds: [] };
    expect(
      isEventStaff({
        memberRoleIds: ["anything"],
        canManageServer: false,
        settings: empty,
      }),
    ).toBe(false);
    expect(
      isEventStaff({
        memberRoleIds: [],
        canManageServer: false,
        settings: null,
      }),
    ).toBe(false);
    expect(
      isEventStaff({
        memberRoleIds: [],
        canManageServer: true,
        settings: null,
      }),
    ).toBe(true);
  });
});
