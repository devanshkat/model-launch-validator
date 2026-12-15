<script lang="ts">
  let { message, kind = 'info' }: { message: string; kind?: 'info' | 'error' } = $props();
</script>

<div
  class={'notice ' + kind}
  role={kind === 'error' ? 'alert' : 'status'}
>
  {message}
</div>
