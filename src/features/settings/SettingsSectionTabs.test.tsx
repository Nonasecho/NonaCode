import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SettingsSection } from '../../domain/settingsNavigation';
import { SettingsSectionTabs } from './SettingsSectionTabs';

describe('SettingsSectionTabs', () => {
  it('exposes selected tab semantics and keyboard navigation', () => {
    render(<TabsHarness />);
    const providerTab = screen.getByRole('tab', { name: 'Provider 与 Model' });
    const agentTab = screen.getByRole('tab', { name: 'Agent 与委派' });
    const stageTab = screen.getByRole('tab', { name: 'Stage 与工作流' });
    const executionTab = screen.getByRole('tab', { name: '执行与协作' });
    const cronTab = screen.getByRole('tab', { name: 'Cron 任务' });
    const appTab = screen.getByRole('tab', { name: '应用' });
    const toolsTab = screen.getByRole('tab', { name: '工具与 Hooks' });

    expect(providerTab).toHaveAttribute('aria-selected', 'true');
    expect(providerTab).toHaveAttribute('aria-controls', 'settings-panel-providers');
    expect(providerTab).toHaveAttribute('tabindex', '0');
    expect(agentTab).toHaveAttribute('tabindex', '-1');
    expect(stageTab).toHaveAttribute('tabindex', '-1');
    expect(executionTab).toHaveAttribute('tabindex', '-1');
    expect(cronTab).toHaveAttribute('aria-controls', 'settings-panel-cron');
    expect(cronTab).toHaveAttribute('tabindex', '-1');
    expect(appTab).toHaveAttribute('aria-controls', 'settings-panel-app');
    expect(appTab).toHaveAttribute('tabindex', '-1');
    expect(toolsTab).toHaveAttribute('aria-controls', 'settings-panel-tools');
    expect(toolsTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(providerTab, { key: 'ArrowRight' });
    expect(agentTab).toHaveAttribute('aria-selected', 'true');
    expect(agentTab).toHaveFocus();

    fireEvent.keyDown(agentTab, { key: 'ArrowRight' });
    expect(stageTab).toHaveAttribute('aria-selected', 'true');
    expect(stageTab).toHaveFocus();

    fireEvent.keyDown(stageTab, { key: 'ArrowRight' });
    expect(executionTab).toHaveAttribute('aria-selected', 'true');
    expect(executionTab).toHaveFocus();

    fireEvent.keyDown(executionTab, { key: 'ArrowRight' });
    expect(cronTab).toHaveAttribute('aria-selected', 'true');
    expect(cronTab).toHaveFocus();

    fireEvent.keyDown(cronTab, { key: 'ArrowRight' });
    expect(appTab).toHaveAttribute('aria-selected', 'true');
    expect(appTab).toHaveFocus();

    fireEvent.keyDown(appTab, { key: 'ArrowRight' });
    expect(toolsTab).toHaveAttribute('aria-selected', 'true');
    expect(toolsTab).toHaveFocus();

    fireEvent.keyDown(toolsTab, { key: 'ArrowRight' });
    expect(providerTab).toHaveAttribute('aria-selected', 'true');
    expect(providerTab).toHaveFocus();

    fireEvent.keyDown(providerTab, { key: 'ArrowLeft' });
    expect(toolsTab).toHaveAttribute('aria-selected', 'true');
    expect(toolsTab).toHaveFocus();

    fireEvent.keyDown(toolsTab, { key: 'ArrowLeft' });
    expect(appTab).toHaveAttribute('aria-selected', 'true');
    expect(appTab).toHaveFocus();

    fireEvent.keyDown(appTab, { key: 'ArrowLeft' });
    expect(cronTab).toHaveAttribute('aria-selected', 'true');
    expect(cronTab).toHaveFocus();

    fireEvent.keyDown(cronTab, { key: 'ArrowLeft' });
    expect(executionTab).toHaveAttribute('aria-selected', 'true');
    expect(executionTab).toHaveFocus();

    fireEvent.keyDown(executionTab, { key: 'Home' });
    expect(providerTab).toHaveAttribute('aria-selected', 'true');
    expect(providerTab).toHaveFocus();

    fireEvent.keyDown(providerTab, { key: 'End' });
    expect(toolsTab).toHaveAttribute('aria-selected', 'true');
    expect(toolsTab).toHaveFocus();

    fireEvent.click(agentTab);
    expect(agentTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(cronTab);
    expect(cronTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(appTab);
    expect(appTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(toolsTab);
    expect(toolsTab).toHaveAttribute('aria-selected', 'true');
  });
});

function TabsHarness() {
  const [section, setSection] = useState<SettingsSection>('providers');
  return <SettingsSectionTabs activeSection={section} onChange={setSection} />;
}
