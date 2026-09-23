import { useCallback } from 'react';
import type { AppView } from '../../domain/appView';
import type { HistoryMessageSegment } from '../../domain/historySearch';
import type { SettingsSection } from '../../domain/settingsNavigation';

/**
 * Shell routing and the cancel-on-leave policy: the five entry points that move the shell between
 * surfaces, together with the work they abandon on the way out.
 *
 * The cluster the plan calls R is a facade, not a state owner. Its five members all end in one of
 * two navigation setters - `setSettingsSection` for the settings tabs, `setActiveView` for
 * everything else - and what makes them one module is the policy they share: leaving a surface
 * cancels the in-flight work of the surface being left, so a response that arrives after the user
 * has walked away cannot land in the surface they moved to. Two of the five are composite entry
 * points built on top of that policy: `openProviderSettings` is the chat composer's "no model
 * configured" handoff into the provider section, and `toggleHeaderSearch` routes back to the
 * workbench before opening the history search panel.
 *
 * The seam falls here because neither state slot can move. `activeView` and `settingsSection` are
 * read by the shell's own JSX - they decide which screen renders and which sidebar, header and
 * right-sidebar state is shown - and by eight screen hooks that take "is my surface active" as a
 * constructor argument, five of them called before the position this hook has to occupy (it has
 * to sit ahead of the cron-handoff effect, which calls `navigateToView`). So the shell keeps the
 * state and injects the setters, exactly as W and C do, and this module owns only the transitions.
 * Nothing else is owned here: R has no state, no ref and no effect, so the five callbacks are the
 * only thing that moves.
 *
 * The input is deliberately wide - five screen handles and the conversation catalog are passed
 * whole rather than as the single method each one contributes. That is what keeps every dependency
 * array below literally identical to the shell's, which is in turn what keeps `navigateToView`'s
 * identity profile unchanged. That matters beyond tidiness: the cron-handoff effect in the shell
 * calls `navigateToView` and lists it in its own dependency array, so a callback whose identity
 * changed on every render would make that effect re-run on every render. A freshly built
 * `{ cancelWork: providerScreen.cancelWork }` wrapper would do exactly that if the dependency array
 * named the wrapper; naming `providerScreen.cancelWork` and passing the handle through unchanged
 * means the callback still changes identity exactly when it used to - when `activeView` or one of
 * the cancel handles changes.
 *
 * The three cancellation policies are three different policies on purpose, and they are preserved
 * verbatim rather than unified, because unifying them would be a behaviour change:
 *
 * 1. `changeSettingsSection` cancels only the surface of the section being left, and only after
 *    the "same section" early return, so re-selecting the current tab is a no-op.
 * 2. `navigateToView` cancels all six settings surfaces, but only on the settings -> non-settings
 *    edge; moving between non-settings views cancels nothing. It also drops the history search
 *    panel for every target other than the workbench.
 * 3. `locateHistorySegment` cancels the provider surface alone, a narrower policy than the one
 *    above; that asymmetry is deliberate here rather than derived, so it is left as it was.
 *
 * No effect lives here. The five callbacks are created at the position in the shell's hook order
 * where the first of them used to be, so no effect registration moves; only the relative order of
 * `useCallback` calls changes, which React attaches no ordering semantics to.
 */
export interface ShellRoutingStateInput {
  /**
   * The two navigation slots. Both stay in the shell: its JSX reads them on every render, and
   * eight screen hooks take them as an "is my surface active" argument, so they are injected
   * rather than owned.
   */
  activeView: AppView;
  settingsSection: SettingsSection;
  setSettingsSection: (section: SettingsSection) => void;
  setActiveView: (view: AppView) => void;
  /** The cancel handles of the two settings surfaces that are not screen hooks of their own. */
  cancelAppSettingsWork: () => void;
  cancelSystemToolsWork: () => void;
  /**
   * The screen handles, passed whole so the dependency arrays below stay identical to the shell's
   * - see the module note on `navigateToView`'s identity.
   */
  providerScreen: { cancelWork: () => void };
  agentScreen: { cancelWork: () => void };
  stageScreen: { cancelWork: (clearSnapshot?: boolean) => void };
  executionScreen: { cancelWork: (clearSnapshots?: boolean) => void };
  conversationCatalog: {
    showLocatedSegment: (segment: HistoryMessageSegment) => void;
    activateById: (conversationId: string) => void;
    dismissHistorySearch: () => void;
    toggleHistorySearch: () => void;
  };
}

export interface ShellRoutingState {
  /** Switches the settings tab, cancelling the work of the tab being left. */
  changeSettingsSection: (section: SettingsSection) => void;
  /** The chat composer's "no model configured" handoff into the provider settings section. */
  openProviderSettings: () => void;
  /** Shows a located history hit and jumps to the workbench conversation that owns it. */
  locateHistorySegment: (segment: HistoryMessageSegment) => void;
  /** Switches the main view, cancelling all settings work when leaving the settings surface. */
  navigateToView: (view: AppView) => void;
  /** Routes to the workbench when needed, then toggles the header's history search panel. */
  toggleHeaderSearch: () => void;
}

export function useShellRoutingState({
  activeView,
  settingsSection,
  setSettingsSection,
  setActiveView,
  cancelAppSettingsWork,
  cancelSystemToolsWork,
  providerScreen,
  agentScreen,
  stageScreen,
  executionScreen,
  conversationCatalog,
}: ShellRoutingStateInput): ShellRoutingState {
  const changeSettingsSection = useCallback((section: SettingsSection) => {
    if (section === settingsSection) return;
    if (settingsSection === 'providers') {
      providerScreen.cancelWork();
    } else if (settingsSection === 'agents') {
      agentScreen.cancelWork();
    } else if (settingsSection === 'stages') {
      stageScreen.cancelWork();
    } else if (settingsSection === 'execution') {
      executionScreen.cancelWork();
    } else if (settingsSection === 'app') {
      cancelAppSettingsWork();
    } else if (settingsSection === 'tools') {
      cancelSystemToolsWork();
    }
    setSettingsSection(section);
  }, [
    cancelAppSettingsWork,
    agentScreen.cancelWork,
    executionScreen.cancelWork,
    providerScreen.cancelWork,
    stageScreen.cancelWork,
    cancelSystemToolsWork,
    settingsSection,
  ]);

  // The chat composer's "no model configured" handoff into the provider settings section.
  const openProviderSettings = useCallback(() => {
    changeSettingsSection('providers');
    setActiveView('settings');
  }, [changeSettingsSection]);

  const locateHistorySegment = useCallback((segment: HistoryMessageSegment) => {
    providerScreen.cancelWork();
    conversationCatalog.showLocatedSegment(segment);
    setActiveView('workbench');
    conversationCatalog.activateById(segment.conversationId);
  }, [conversationCatalog.activateById, conversationCatalog.showLocatedSegment, providerScreen.cancelWork]);

  const navigateToView = useCallback((view: AppView) => {
    if (activeView === 'settings' && view !== 'settings') {
      providerScreen.cancelWork();
      agentScreen.cancelWork();
      stageScreen.cancelWork();
      executionScreen.cancelWork();
      cancelAppSettingsWork();
      cancelSystemToolsWork();
    }
    setActiveView(view);
    if (view !== 'workbench') {
      conversationCatalog.dismissHistorySearch();
    }
  }, [activeView, agentScreen.cancelWork, cancelAppSettingsWork, executionScreen.cancelWork, providerScreen.cancelWork, stageScreen.cancelWork, cancelSystemToolsWork, conversationCatalog.dismissHistorySearch]);

  const toggleHeaderSearch = useCallback(() => {
    if (activeView !== 'workbench') navigateToView('workbench');
    conversationCatalog.toggleHistorySearch();
  }, [activeView, conversationCatalog.toggleHistorySearch, navigateToView]);

  return {
    changeSettingsSection,
    openProviderSettings,
    locateHistorySegment,
    navigateToView,
    toggleHeaderSearch,
  };
}
