# Observatory design QA

Compared the selected conversation-drawer concept with the Linux ARM64 AppImage at a 1440 × 1024 desktop viewport. The concept was scaled to the same viewport for comparison. The full comparison uses a live 64-task run. The detail comparison uses a running research swarm with an editable conversation.

## Findings and fixes

- **Title contrast.** The shared heading rule applied dark text to the observatory header. The heading now inherits the light toolbar color. The packaged interaction check confirmed the computed color and the final screenshot shows the change.
- **Map hierarchy.** Persistent dispatch links made the live run look like a hub-and-spoke diagram. The observatory now shows transient pulses for recent message events, with persistent paths scoped to the selected agent. The camera and lane tails were adjusted in the same pass. The rendered field uses actual agents and their lane assignments. The mockup has denser decorative trails.
- **Drawer spacing.** A short transcript reserved an unnecessary blank area. The transcript now grows up to a scrollable height cap. An active swarm exposes the composer, and a recorded run exposes its transcript.

## Review

- **Typography.** The run title and drawer title lead their surfaces. Existing Plus Jakarta Sans and JetBrains Mono are retained for consistency. Dense timestamps and controls use smaller text than the conversation.
- **Layout.** The 3D field fills the window, the replay bar sits at the bottom, and the warm conversation drawer sits above it on the left. The tool dock opens on the right. The packaged interaction check also verified the compact layout at a 768-pixel test viewport.
- **Color.** The dark blue-green observatory, muted flock colors, and warm conversation surface follow the concept. Text and selected controls have explicit foreground states.
- **Graphics.** The map is WebGL driven by the actual roster, states, and message events. Lane groupings and conversation length vary with the run.
- **Content and interaction.** Board, Conversation, Views, and Tools have distinct actions. The AppImage preserved the selected agent, replay position, unsaved A2UI preview, swarm draft, and native browser tab state when switching surfaces.
- **Scale and verification.** The final AppImage displayed a real 64-task run over four paired worker processes and 16 concurrent assignments. The verifier paused the run after finding incorrect model outputs. This exercise validates the live observatory at that workload and the visible failure path.
- **Live Legion attachment.** The ARM64 AppImage rendered 1,000 seeded records supplied by the upstream Legion controller and reflected an agent status change sent through its heartbeat API. Two Msgboard agent identities posted to the actual board. The read-only attachment followed posts and replies and retained the chosen agent, channel, and replay time between views. The controller test exercised the observation APIs without launching Harbor workloads.
- **Large native workflow.** In the packaged desktop, a synthetic catalog audit completed 1,024 assignments with real model calls. The recovery check used **Board → Members** to fix seven reports and preserved the selected assignments' previous reports. The other 993 worker receipts remained unchanged. A separate check matched all 1,000 reports against the input records, confirmed coverage across 23 batch reviews, and verified that replay hid the final review before it occurred.
- **Dense lane layout.** The earlier overview placed 112 worker lanes around one ring. The AppImage reopened a checkpoint from that same 1,024-assignment run and spread the groups across the WebGL field. Choosing an eight-worker lane moved the camera to it. The field and message board stayed side by side at desktop widths of 1,440 and 900 pixels and at a 768-pixel test viewport. At 500 pixels, closing the board restored the full-width map. Camera reset worked with the board open at desktop widths, and the recording replayed to its first event.
- **Lane spacing and framing.** The packaged observatory replayed two 1,024-assignment recordings, including the 116-lane catalog audit. The 3D camera kept all agent points in frame after orbiting and resetting with the board open. The 2D fallback drew separate lane outlines, kept all eight labels clear in the 768-pixel catalog view, and preserved lane selection and replay in both recordings.
- **2D fallback.** With WebGL disabled, the same AppImage opened the 1,024-assignment checkpoint and kept the board, lane picker, and replay usable at the same viewport sizes.
- **Ceiling-run recording.** The AppImage exported the completed free-form run with 896 workers and 1,024 assignments. A clean desktop profile reopened the recording without a model connection, showed the published summary, hid it at the first replay event, and restored it at the latest event.

final result: passed
