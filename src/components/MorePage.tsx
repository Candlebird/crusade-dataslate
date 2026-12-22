import { useCloud } from '../cloud/CloudSync';
import { href } from '../route';
import { Icon, type IconName } from './Icon';

/** Everything that isn't one of the main places: a plain list of links. */
export default function MorePage() {
  const { isGm } = useCloud();
  const links: { icon: IconName; name: string; what: string; href: string }[] = [
    { icon: 'g:quill-ink', name: 'Getting started', what: 'How to import an army, play and record a battle.', href: href.guide() },
    { icon: 'g:scroll-unfurled', name: 'Rules', what: 'The crusade rules, traits, relics and Nexus Wars.', href: href.rules() },
    { icon: 'g:bookshelf', name: 'Army books', what: 'Import and update books from Army Forge.', href: href.books() },
    { icon: 'g:gears', name: 'Settings', what: 'House rules, players and this device.', href: href.settings() },
    ...(isGm ? [
      { icon: 'g:crown' as IconName, name: 'Run the campaign', what: 'GM: the round, factions and the map.', href: href.campaignGm() },
      { icon: 'g:eyeball' as IconName, name: 'GM review', what: "GM: players' finished games, and the sandbox.", href: href.review() },
    ] : [
      { icon: 'g:test-tubes' as IconName, name: 'Playtest', what: 'Try any army to help check the balance. Nothing is saved.', href: href.playtest() },
    ]),
  ];
  return (
    <>
      <h1>More</h1>
      <ul className="more-links">
        {links.map((l) => (
          <li key={l.name}><a href={l.href}><Icon name={l.icon} /><span><b>{l.name}</b><span className="muted">{l.what}</span></span><Icon name="l:chevron-right" /></a></li>
        ))}
      </ul>
    </>
  );
}
