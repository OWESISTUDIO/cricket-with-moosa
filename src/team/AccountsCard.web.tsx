import { Group, Row } from '@/ui/SettingsKit';

/** In a browser, accounts are connected in the phone app. */
export function AccountsGroup(_props: { hideGoLiveTo?: boolean } = {}) {
  return (
    <Group title="Accounts" footer="Connect accounts in the phone app.">
      <Row first icon="logo-youtube" colour="#FF0000" title="YouTube" sub="Phone app only" />
      <Row icon="logo-facebook" colour="#1877F2" title="Facebook" sub="Phone app only" />
    </Group>
  );
}
