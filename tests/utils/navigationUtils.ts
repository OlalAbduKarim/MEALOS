import { FeatureViewType, RibbonTabConfig, RibbonTabId } from '../types';

export const VIEW_TO_RIBBON_TAB_MAP: Record<FeatureViewType, RibbonTabId> = {
  // Project Space
  indicator_dashboard: 'project_home',
  indicator_tracking_table: 'project_home',
  indicator_library: 'project_home',
  indicator_version_control: 'project_home',

  // MEAL Workspace
  meal_workspace: 'meal_workspace',
  programme_flow_map: 'meal_workspace',
  pdf_studio: 'meal_workspace',
  kobo_integration: 'meal_workspace',

  // M&E Frameworks
  logframe_designer: 'frameworks',
  toc_designer: 'frameworks',
  results_framework_designer: 'frameworks',
  pirs_templates: 'frameworks',
  risk_register: 'frameworks',

  // Data & Datasets
  data_period_tracking: 'data_management',
  datasets_workspace: 'data_management',
  form_builder: 'data_management',
  manage_forms: 'data_management',
  form_templates: 'data_management',
  form_submissions: 'data_management',
  mobile_app_sync: 'data_management',
  import_data: 'data_management',
  export_data: 'data_management',
  data_cleaning_tools: 'data_management',

  // Analysis & Reports
  analysis_stats: 'analysis_reporting',
  view_dashboards: 'analysis_reporting',
  edit_dashboards: 'analysis_reporting',
  multi_project_dashboard: 'analysis_reporting',
  export_visuals: 'analysis_reporting',
  advanced_analytics_tools: 'analysis_reporting',
  qualitative_analysis: 'analysis_reporting',
  ai_insights: 'analysis_reporting',
  generate_report: 'analysis_reporting',
  report_templates: 'analysis_reporting',
  scheduled_reports: 'analysis_reporting',
  project_map: 'analysis_reporting',
  map_layers: 'analysis_reporting',

  // Learning & Team
  success_stories_repo: 'learning_collaboration',
  lessons_learned_tracker: 'learning_collaboration',
  recommendations_matrix: 'learning_collaboration',
  evaluation_management: 'learning_collaboration',
  accountability_safeguarding: 'learning_collaboration',
  stakeholder_meetings: 'learning_collaboration',
  project_comments: 'learning_collaboration',
  qualitative_documents: 'learning_collaboration',
  share_center: 'learning_collaboration',

  // Tasks & Workflow
  meal_activity_tracker: 'task_project_management',
  my_tasks: 'task_project_management',
  project_tasks: 'task_project_management',
  workflow_designer: 'task_project_management',

  // System Admin
  manage_users: 'admin',
  manage_roles: 'admin',
  audit_trail: 'admin',
  backup_recovery_tools: 'admin',
  localization_settings: 'admin',
  api_management: 'admin',
  webhook_config: 'admin',
  notifications_config: 'admin',
  task_manager_integrations: 'admin',
  external_system_integrations: 'admin',
};

export function getDefaultViewForRibbonTab(tabId: RibbonTabId): FeatureViewType | null {
  switch (tabId) {
    case 'home':
    case 'project_home':
      return null;
    case 'meal_workspace':
      return 'meal_workspace';
    case 'frameworks':
      return 'logframe_designer';
    case 'data_management':
      return 'data_period_tracking';
    case 'analysis_reporting':
      return 'analysis_stats';
    case 'learning_collaboration':
      return 'success_stories_repo';
    case 'task_project_management':
      return 'meal_activity_tracker';
    case 'admin':
      return 'manage_users';
    default:
      return null;
  }
}

export function getRibbonTabForView(
  view: FeatureViewType | null,
  availableTabs: RibbonTabConfig[],
  preferredTab?: RibbonTabId
): RibbonTabId {
  const hasTab = (id: RibbonTabId | undefined): id is RibbonTabId =>
    Boolean(id && availableTabs.some(t => t.id === id));

  if (preferredTab && hasTab(preferredTab)) {
    return preferredTab;
  }

  if (view === null) {
    if (hasTab('project_home')) return 'project_home';
    if (hasTab('home')) return 'home';
    return availableTabs[0]?.id || 'home';
  }

  const mapped = VIEW_TO_RIBBON_TAB_MAP[view];
  if (hasTab(mapped)) {
    return mapped;
  }

  // Fallback when e.g. a non-admin views an admin/cross view on Home ribbon
  return availableTabs[0]?.id || 'project_home';
}

export const FEATURE_VIEW_LABELS: Record<FeatureViewType, string> = {
  indicator_dashboard: 'Indicator Dashboard',
  meal_workspace: 'MEAL Workspace',
  programme_flow_map: 'Programme Flow Map',
  pdf_studio: 'PDF Export Studio',
  meal_activity_tracker: 'MEAL Activity Tracker',
  kobo_integration: 'KoboToolbox Integration',
  logframe_designer: 'LogFrame Designer',
  toc_designer: 'Theory of Change Editor',
  results_framework_designer: 'Results Chain Editor',
  indicator_library: 'Indicator Library',
  pirs_templates: 'PIRS Templates',
  indicator_version_control: 'Indicator Version Control',
  form_builder: 'Form Builder',
  manage_forms: 'Manage Forms',
  form_templates: 'Form Templates',
  mobile_app_sync: 'Mobile / Offline Sync',
  import_data: 'Import Data',
  export_data: 'Export Data',
  data_cleaning_tools: 'Data Cleaning & DQA',
  qualitative_documents: 'Qualitative Documents',
  qualitative_analysis: 'Qualitative Analysis',
  indicator_tracking_table: 'Indicator Tracking Table',
  view_dashboards: 'Project Dashboards',
  edit_dashboards: 'Edit Dashboards',
  multi_project_dashboard: 'Multi-Project Dashboard',
  export_visuals: 'Export Visuals & Reports',
  advanced_analytics_tools: 'Statistical Analysis',
  ai_insights: 'AI Insights',
  generate_report: 'Generate MEAL Report',
  report_templates: 'Report Templates',
  scheduled_reports: 'Scheduled Reports',
  project_map: 'GIS / Spatial Project Map',
  map_layers: 'GIS Map Layers',
  success_stories_repo: 'Success Stories',
  lessons_learned_tracker: 'Lessons Learned',
  recommendations_matrix: 'Recommendations Matrix',
  stakeholder_meetings: 'Meeting & Review Log',
  manage_users: 'Manage Users',
  manage_roles: 'Manage Roles',
  my_tasks: 'My Assigned Tasks',
  project_tasks: 'Project Tasks & Timeline',
  workflow_designer: 'Workflow Designer',
  project_comments: 'Feedback & Complaints',
  share_center: 'Share Center',
  notifications_config: 'Notifications',
  task_manager_integrations: 'Task Integrations',
  api_management: 'API & Integration Management',
  audit_trail: 'Audit Trail',
  webhook_config: 'Webhook Configuration',
  backup_recovery_tools: 'Backup & Export Archive',
  localization_settings: 'Organisation Localization',
  external_system_integrations: 'External Integrations',
  evaluation_management: 'Evaluation Management',
  accountability_safeguarding: 'Accountability & Safeguarding',
  risk_register: 'Risk Register',
  form_submissions: 'Form Submissions',
  data_period_tracking: 'Data & Period Tracking',
  datasets_workspace: 'Datasets Workspace',
  analysis_stats: 'Statistical Analysis',
};
