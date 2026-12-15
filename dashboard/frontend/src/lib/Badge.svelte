<script lang="ts">
  import { tone, human } from './format';

  let { value }: { value: string } = $props();
</script>

<span class={'badge ' + tone(value)}>{human(value)}</span>
