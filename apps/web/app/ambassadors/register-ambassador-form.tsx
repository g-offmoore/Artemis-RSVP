"use client";

import { useActionState } from "react";
import { registerAmbassadorAction, ActionState } from "../actions";

const emptyState: ActionState = { ok: false, message: "" };

export function RegisterAmbassadorForm() {
  const [state, action, pending] = useActionState(registerAmbassadorAction, emptyState);

  return (
    <form action={action} className="form-grid">
      <div className="field">
        <label htmlFor="host-discord-id">Discord user ID</label>
        <input id="host-discord-id" name="discordUserId" required pattern="^\d{17,20}$" placeholder="Right-click them in Discord → Copy User ID" />
      </div>
      <div className="field">
        <label htmlFor="host-name">Name</label>
        <input id="host-name" name="displayName" required placeholder="As players know them" />
      </div>
      <div className="field">
        <label htmlFor="host-games">Games or activities they run</label>
        <input id="host-games" name="supportedGameSystems" placeholder="D&D, Daggerheart, Pathfinder" />
        <small className="muted">Separate with commas. Leave blank for anything.</small>
      </div>
      <div className="field">
        <label htmlFor="host-soft">Usual seats</label>
        <input id="host-soft" name="defaultSoftCap" type="number" min={1} max={20} defaultValue={6} />
      </div>
      <div className="field">
        <label htmlFor="host-hard">Most seats</label>
        <input id="host-hard" name="defaultHardCap" type="number" min={1} max={20} defaultValue={7} />
      </div>
      <div className="field">
        <label htmlFor="host-type">Usual table type</label>
        {/* TODO(product-feedback): Replace fixed table type options with
        configurable categories per game system/series. Until then, this UI
        should stay aligned with the domain PlayerCategory enum. */}
        <select id="host-type" name="defaultTableType" defaultValue="MIXED">
          <option value="MIXED">Mixed</option>
          <option value="AL_LEGAL">AL Legal</option>
          <option value="HOMEBREW">Homebrew</option>
          <option value="ONE_SHOT">One Shot</option>
        </select>
      </div>
      <div className="field span-all">
        <label htmlFor="host-notes">Notes</label>
        <textarea id="host-notes" name="notes" rows={2} placeholder="Only staff see these" />
      </div>
      <div className="form-actions span-all">
        <button className="button" type="submit" disabled={pending}>
          {pending ? "Adding…" : "Add host"}
        </button>
        {state.message && (
          <p className={state.ok ? "form-message ok" : "form-message error"} role="status">
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
