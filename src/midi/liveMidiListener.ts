import { useEffect } from 'react';
import type { Input } from 'webmidi';
import { onNRPNScoped, onControlChangeScoped, runWithoutMidiOutput } from './transport/webMidi';
import { parseCapabilityNRPN } from './nrpn/capabilities';
import { usePatchStore } from '../stores/patchStore';
import { useSynthStore } from '../stores/synthStore';
import { USE_MIDI_DEVICE } from '../config';
import { applyIncomingNRPN, applyIncomingCC } from './nrpn/liveApply';

export { applyIncomingNRPN, applyIncomingCC } from './nrpn/liveApply';

/**
 * Permanent background MIDI input listener that updates `usePatchStore` in real time
 * when knobs/buttons are manipulated on the PreenFM3, without ever re-emitting MIDI.
 */
export function useLiveMidiListener(
  selectedInput: Input | null,
  activeChannel: number,
  enabled = USE_MIDI_DEVICE,
) {
  useEffect(() => {
    if (!enabled || !selectedInput) return;

    console.log(`🎹 Live MIDI listener active on "${selectedInput.name}" (ch ${activeChannel})`);

    const unsubNRPN = onNRPNScoped((nrpn, channel) => {
      if (channel !== activeChannel) return;

      const capability = parseCapabilityNRPN(nrpn);
      if (capability) {
        useSynthStore.getState().mergeCapabilities(capability);
        return;
      }

      const { isPulling, isPushing } = usePatchStore.getState();
      if (isPulling || isPushing) return;

      const raw = (nrpn.valueMSB << 7) | nrpn.valueLSB;
      let applied = false;
      runWithoutMidiOutput(() => {
        usePatchStore.getState().applyIncomingPatchUpdate((patch) => {
          applied = applyIncomingNRPN(patch, nrpn);
        });
      });
      console.log(`🎛️ Live NRPN [${nrpn.paramMSB},${nrpn.paramLSB}] = ${raw} (ch ${channel}) → ${applied ? 'applied' : 'unmapped'}`);
    }, selectedInput);

    const unsubCC = onControlChangeScoped((controller, rawValue, channel) => {
      if (channel !== activeChannel) return;
      const { isPulling, isPushing } = usePatchStore.getState();
      if (isPulling || isPushing) return;

      // Skip NRPN transport CCs without noisy logs
      if (controller === 6 || controller === 38 || controller === 98 || controller === 99) {
        return;
      }

      let applied = false;
      runWithoutMidiOutput(() => {
        usePatchStore.getState().applyIncomingPatchUpdate((patch) => {
          applied = applyIncomingCC(patch, controller, rawValue);
        });
      });
      console.log(`🎛️ Live CC #${controller} = ${rawValue} (ch ${channel}) → ${applied ? 'applied' : 'unmapped'}`);
    }, selectedInput);

    return () => {
      unsubNRPN?.();
      unsubCC?.();
    };
  }, [selectedInput, activeChannel, enabled]);
}
