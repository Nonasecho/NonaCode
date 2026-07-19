import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SettingsSectionTabs, type SettingsSection } from './SettingsSectionTabs';

describe('SettingsSectionTabs', () => {
  it('exposes selected tab semantics and keyboard navigation', () => {
    render(<TabsHarness />);
    const providerTab = screen.getByRole('tab', { name: 'Provider 与 Model' });
    const agentTab = screen.getByRole('tab', { name: 'Agent 与委派' });

    expect(providerTab).toHaveAttribute('aria-selected', 'true');
    expect(providerTab).toHaveAttribute('aria-controls', 'settings-panel-providers');
    expect(providerTab).toHaveAttribute('tabindex', '0');
    expect(agentTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(providerTab, { key: 'ArrowRight' });
    expect(agentTab).toHaveAttribute('aria-selected', 'true');
    expect(agentTab).toHaveFocus();

    fireEvent.keyDown(agentTab, { key: 'Home' });
    expect(providerTab).toHaveAttribute('aria-selected', 'true');
    expect(providerTab).toHaveFocus();

    fireEvent.click(agentTab);
    expect(agentTab).toHaveAttribute('aria-selected', 'true');
  });
});

function TabsHarness() {
  const [section, setSection] = useState<SettingsSection>('providers');
  return <SettingsSectionTabs activeSection={section} onChange={setSection} />;
}
