import { NAV_ITEMS } from "../config/navigation";

export default function NavLinksList({
  items = NAV_ITEMS,
  className = "",
  linkClassName = "",
  itemKeyPrefix = "",
  ghost = false,
}) {
  return (
    <ul class={className}>
      {items.map((item, index) => (
        <li key={`${itemKeyPrefix}${item.href ?? item.label ?? index}`}>
          {ghost ? (
            <span class={`nav-link ${linkClassName}`.trim()}><span class="nav-label">{item.label}</span></span>
          ) : (
            <a
              href={item.href}
              target={item.target}
              rel={item.rel}
              class={`nav-link ${linkClassName}`.trim()}
            >
              <span class="nav-label">{item.label}</span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
