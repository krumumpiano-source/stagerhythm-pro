export class PedalController {
  constructor(onAction) {
    this.onAction = onAction;
    this.learningAction = null;

    this.bindings = {
      start_stop: 'HID:Space',
      trigger_fill: null,
      trigger_break: null,
      trigger_fade_out: null,
      next_var: null,
      go_var1: null,
      go_var2: null,
      go_var3: null,
      go_var4: null,
      go_intro1: null,
      trigger_ending: null,
      cut_2_4: null,
      cut_3_4: null,
      cut_5_4: null,
      next_song: null,
      previous_song: null
    };

    this.initKeyboardListener();
    this.initWebMidi();
  }

  startLearn(actionId, onLearned) {
    this.learningAction = { actionId, onLearned };
  }

  cancelLearn() {
    this.learningAction = null;
  }

  clearBinding(actionId) {
    this.bindings[actionId] = null;
  }

  makeHidSignature(e) {
    const mods = [];
    if (e.shiftKey) mods.push('Shift');
    if (e.altKey) mods.push('Alt');
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.metaKey) mods.push('Meta');
    return mods.length ? `HID:${mods.join('+')}+${e.code}` : `HID:${e.code}`;
  }

  handleIncomingTrigger(signature) {
    if (this.learningAction) {
      const { actionId, onLearned } = this.learningAction;

      for (const [k, v] of Object.entries(this.bindings)) {
        if (v === signature && k !== actionId) {
          this.bindings[k] = null;
        }
      }

      this.bindings[actionId] = signature;
      this.learningAction = null;
      if (onLearned) onLearned(signature, { ...this.bindings });
      return;
    }

    for (const [actionId, boundSig] of Object.entries(this.bindings)) {
      if (boundSig === signature) {
        this.onAction(actionId);
        return;
      }
    }
  }

  initKeyboardListener() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const tag = document.activeElement?.tagName;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
      if (
        document.getElementById('appModalBackdrop')?.classList.contains('open') ||
        document.getElementById('velocityPresetBackdrop')?.classList.contains('open') ||
        document.getElementById('vstPluginBackdrop')?.classList.contains('open')
      ) {
        return;
      }

      const sig = this.makeHidSignature(e);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      this.handleIncomingTrigger(sig);
    });
  }

  async initWebMidi() {
    const statusEl = document.getElementById('midiDeviceStatus');
    if (!navigator.requestMIDIAccess) {
      if (statusEl) {
        statusEl.textContent = 'Bluetooth HID mode ready (on iPad Safari, set the foot switch to Keyboard/HID mode)';
      }
      return;
    }

    try {
      const access = await navigator.requestMIDIAccess();
      const bindInputs = () => {
        if (statusEl) {
          statusEl.textContent = `Ready for MIDI & Bluetooth HID (${access.inputs.size} MIDI ports)`;
        }
        access.inputs.forEach((input) => {
          input.onmidimessage = (msg) => {
            const [status, data1, data2] = msg.data || [];
            const cmd = status & 0xf0;
            const ch = status & 0x0f;

            const isPress = (cmd === 0x90 && data2 > 0) || (cmd === 0xb0 && data2 >= 64);
            if (!isPress) return;

            const sig = `MIDI_CH${ch + 1}_${cmd === 0x90 ? 'NOTE' : 'CC'}_${data1}`;
            this.handleIncomingTrigger(sig);
          };
        });
      };

      bindInputs();
      access.onstatechange = bindInputs;
    } catch {
      if (statusEl) {
        statusEl.textContent = 'MIDI permission denied (Bluetooth keyboard/HID foot switch still works)';
      }
    }
  }
}
