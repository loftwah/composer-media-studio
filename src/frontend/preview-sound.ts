import { useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";

// One monitor per editor. Only visible media controls participate, never
// background decoders, render settings or the device's system volume.
export function usePreviewSound() {
  const section = useRef<HTMLElement>(null);
  const preference = useRef({ muted: false, volume: 1 });
  const [muted, setMuted] = useState(false);

  function apply(player: HTMLMediaElement) {
    const sound = preference.current;
    if (player.muted !== sound.muted) player.muted = sound.muted;
    // On iOS, volume may only be changeable through hardware.
    if (player.volume !== sound.volume) {
      try { player.volume = sound.volume; } catch { /* retain native control */ }
    }
  }

  // Child editors can add a new player without re-rendering their parent.
  // Apply the preference as soon as the control appears, before playback.
  useLayoutEffect(() => {
    const root = section.current;
    if (!root) return;
    const observer = new MutationObserver(entries => {
      for (const entry of entries) for (const node of entry.addedNodes) {
        if (node instanceof HTMLMediaElement && node.controls) apply(node);
        else if (node instanceof Element) node.querySelectorAll<HTMLMediaElement>("video[controls],audio[controls]").forEach(apply);
      }
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  function change(mute: boolean, volume = preference.current.volume) {
    preference.current = { muted: mute, volume };
    setMuted(mute);
    for (const player of section.current?.querySelectorAll<HTMLMediaElement>("video[controls],audio[controls]") ?? []) {
      apply(player);
    }
  }

  function onVolumeChangeCapture(event: SyntheticEvent) {
    const source = event.target;
    if (source instanceof HTMLMediaElement && source.controls) change(source.muted, source.volume);
  }

  function onLoadedMetadataCapture(event: SyntheticEvent) {
    const player = event.target;
    if (player instanceof HTMLMediaElement && player.controls) apply(player);
  }

  function onPlayCapture(event: SyntheticEvent) {
    const player = event.target;
    if (!(player instanceof HTMLMediaElement) || !player.controls) return;
    apply(player);
    for (const other of section.current?.querySelectorAll<HTMLMediaElement>("video[controls],audio[controls]") ?? []) {
      if (other !== player && !other.paused) other.pause();
    }
  }

  return { muted, change, listeners: { ref: section, onVolumeChangeCapture, onLoadedMetadataCapture, onPlayCapture } };
}
