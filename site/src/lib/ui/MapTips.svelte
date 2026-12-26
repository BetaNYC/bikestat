<script>
	// The tip at the bottom left: how to read what is drawn now, and a word when the backup street map is in use.
	/** @type {{ note: string, street: string, open: boolean, phone: boolean, onopen: (open: boolean) => void }} */
	let { note, street, open, phone, onopen } = $props();
</script>

{#if open}
	<!-- No box until there is a tip to show: while the data loads it was an empty box with only its × (2026-12-04). -->
	{#if note || street}
	<div class="note" class:phone id="map-tips">
		<p role="status">{note}{street ? ` ${street}` : ''}</p>
		<button type="button" class="note-close" aria-label="Hide map tips" title="Hide map tips" onclick={() => onopen(false)}>
			<span aria-hidden="true">×</span>
		</button>
	</div>
	{/if}
{:else}
	<div class="note-min">
		{#if street}<p class="note-alert" role="status">{street}</p>{/if}
		<button type="button" class="note-pill" aria-expanded="false" onclick={() => onopen(true)}>
			<span class="i" aria-hidden="true">i</span> Map tips
		</button>
	</div>
{/if}

<style>
	.note { position: absolute; left: 10px; bottom: 28px; z-index: 2; margin: 0; max-width: min(520px, calc(100% - 20px)); font-size: .78125rem;
		background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	/* with very big text on a small phone it scrolls, and its × stays in reach */
	.note { box-sizing: border-box; max-height: calc(100% - 38px); overflow-y: auto; display: flex; align-items: flex-start; gap: 6px; padding-right: 2px !important; }
	.note p { margin: 0; }
	.note-close { position: sticky; top: 0; flex: 0 0 1.75rem; width: 1.75rem; height: 1.75rem; margin: -2px 0 -2px 0; padding: 0; border: 0; border-radius: 4px; background: none;
		color: #1f1f1f; font: 700 1.125rem/1 var(--nys-font-family-ui); cursor: pointer; }
	.note-close:hover { background: #e9edf0; }
	.note-min { position: absolute; left: 10px; bottom: 28px; z-index: 2; display: flex; flex-direction: column; align-items: flex-start; gap: 6px;
		max-width: min(520px, calc(100% - 20px)); }
	.note-alert { margin: 0; font-size: .78125rem; background: rgba(255, 255, 255, .92); padding: 4px 8px; border-radius: 4px; }
	.note-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 12px 0 8px; cursor: pointer;
		border: 1px solid var(--nys-color-theme); border-radius: 16px; background: #fff; color: var(--nys-color-theme-strong);
		font: 600 .8125rem var(--nys-font-family-ui); box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
	.note-pill:hover { background: #eef4f8; }
	.note-pill .i { display: inline-grid; place-items: center; width: 1.125rem; height: 1.125rem; border-radius: 50%; background: var(--nys-color-theme);
		color: #fff; font: 700 .75rem/1 Georgia, serif; font-style: italic; }
	.note-close:focus-visible, .note-pill:focus-visible { outline: 3px solid var(--nys-color-focus, #004dd1); outline-offset: 2px; }
	.note.phone { font-size: .75rem; }
	/* a narrow map: the credit wraps to two lines (10px up, 44px tall), so the tips sit above it */
	@container (max-width: 960px) { .note, .note-min { bottom: 62px; } .note { max-height: calc(100% - 72px); } }
</style>
