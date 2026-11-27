import { SandboxPanel } from './SandboxPanel';

// Anyone's Playtest (#/playtest[/:forceId]): the sandbox for a player, to play another army and help check the
// balance. Nothing reaches the real force or the campaign; finished games go to the GM's review as playtests.

export default function PlaytestPage({ forceId }: { forceId?: string }) {
  return <SandboxPanel forceId={forceId} />;
}
