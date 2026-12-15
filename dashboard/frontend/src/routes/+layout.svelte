<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';

  let { children } = $props();

  const links = [
    { href: '/', label: 'Overview', icon: '▤' },
    { href: '/configure', label: 'New evaluation', icon: '＋' },
    { href: '/failures', label: 'Evidence explorer', icon: '⌕' },
    { href: '/compare', label: 'Compare runs', icon: '⇄' }
  ];
</script>

<svelte:head>
  <title>Model Launch Validator | Evaluation workspace</title>
  <meta
    name="description"
    content="Independent offline AI evaluation workspace"
  />
</svelte:head>

<div class="shell">
  <aside class="sidebar">
    <a class="brand" href="/">
      <span class="brand-mark">MV</span>
      <span>
        Model Launch<br />Validator
        <small>LAB / 01</small>
      </span>
    </a>

    <p class="nav-label">WORKSPACE</p>

    <nav aria-label="Main navigation">
      {#each links as link}
        <a
          href={link.href}
          class:active={page.url.pathname === link.href}
          aria-current={page.url.pathname === link.href ? 'page' : undefined}
        >
          <span aria-hidden="true" class="nav-icon">{link.icon}</span>
          {link.label}
        </a>
      {/each}
    </nav>

    <div class="side-bottom">
      <div class="live-indicator"><span></span>Offline workspace</div>
      <p>
        Local synthetic evaluations<br />Independent portfolio project
      </p>
    </div>
  </aside>

  <main class="workspace">
    <header class="topbar">
      <span>AI EVALUATION / SECURITY WORKBENCH</span><span class="environment">● DEMO MODE</span>
    </header>
    <div class="content">{@render children()}</div>
  </main>
</div>
