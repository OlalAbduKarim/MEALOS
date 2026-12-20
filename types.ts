import type React from 'react';

export interface Project {
  id: string;
  name: string;
  description: string;
  startDate: string;
  endDate: string;
  organisationId?: string;
  code?: string;
  sector?: string;
  location?: string;
  targetLocation?: string;
  budget?: number;
  fundingAmount?: number;
  currency?: string;
  donorName?: string;
  grantCode?: string;
  implementingOrg?: string;
  status?: 'Planning' | 'Active' | 'Under Review' | 'Completed' | 'Archived';
  managerName?: string;
  tocGraph?: TocGraph;
}

export enum IndicatorDataType {
  Numeric = "Numeric",
  Percentage = "Percentage",
  Text = "Text",
}

export enum AggregationType {
  NONE = "None",
  SUM = "Sum",
  AVERAGE = "Average",
  COUNT = "Count",
  LATEST = "Latest",
}

export enum IndicatorStatus {
  ON_TRACK = "On Track",
  AT_RISK = "At Risk",
  OFF_TRACK = "Off Track",
  NO_DATA = "No Data",
  NOT_APPLICABLE = "N/A" // For text indicators or where progress isn't relevant
}

export interface StatusThresholds {
  offTrackLessThan: number; // e.g., 70 (anything less than this is off track)
  atRiskLessThan: number;   // e.g., 90 (anything less than this but >= offTrack is at risk)
}

export interface Indicator {
  id: string; // auto-generated
  projectId: string;
  code?: string;
  name: string;
  description: string;
  unitOfMeasure: string;
  dataType: IndicatorDataType;
  targetValue: number | string;
  baselineValue?: number | string;
  baselineDate?: string;
  directionality?: 'higher_is_better' | 'lower_is_better' | 'target_range';
  sector?: string;
  frequency?: string;
  responsibleOfficer?: string;
  
  calculationFormula?: string; 
  aggregationType?: AggregationType; 
  dependsOnIndicatorIds?: string[]; 
  disaggregationCategories?: string[]; 
  
  minValue?: number;
  maxValue?: number;
  targetRangeMin?: number;
  targetRangeMax?: number;
  targetPeriod?: 'monthly' | 'quarterly' | 'annual' | 'cumulative' | 'life_of_project';

  statusThresholds?: StatusThresholds;

  // V2 Relational & PIRS Metadata
  objectiveId?: string;
  frameworkLevel?: 'goal' | 'impact' | 'outcome' | 'output' | 'activity';
  collectionMethod?: string;
  pirsMetadata?: Record<string, any>;

  // V3 Flexible Logframe & Calculation Mode
  logframeItemId?: string | null;
  calculationMode?: 'manual_aggregate' | 'dataset_aggregate';
  unit?: string;
  direction?: 'increase' | 'decrease' | 'maintain';
}

export interface DataPoint {
  id: string; // auto-generated
  indicatorId: string;
  projectId?: string;
  actualValue: number | string;
  collectionDate: string;
  notes?: string;
  tags?: Record<string, string | number>;
  verificationStatus?: 'draft' | 'under_review' | 'verified' | 'rejected';
  verifiedBy?: string;
  submissionId?: string;
  sourceType?: 'manual' | 'native_form' | 'import' | 'offline_sync';
  numerator?: number;
  denominator?: number;
  disaggregatedValues?: Record<string, number>;
  syncStatus?: 'synced' | 'queued' | 'sync_failed';
  offlineCreated?: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface SuccessStory {
  id: string;
  projectId: string;
  title: string;
  narrative: string;
  dateAdded: string;
  narratorName?: string;
  locationName?: string;
  gpsLat?: number | null;
  gpsLng?: number | null;
  imageUrls?: string[];
  audioUrls?: string[];
  linkedSubmissionId?: string | null;
  capturedAt?: string;
  createdBy?: string | null;
  pendingOfflineSync?: boolean;
}

export interface LessonLearned {
  id: string;
  projectId: string;
  title: string;
  description: string;
  category: 'Positive' | 'Negative' | 'Neutral' | 'Observation' | 'Recommendation';
  dateDocumented: string;
  // Optional fields: tags?: string[]; relatedIndicatorIds?: string[]; responsiblePerson?: string; status?: 'Open' | 'Addressed' | 'Closed';
}

export type ModalType = 
  | 'ADD_INDICATOR' 
  | 'EDIT_INDICATOR' 
  | 'ADD_DATA_POINT' 
  | 'CREATE_PROJECT'
  | 'EDIT_PROJECT_DETAILS'
  | 'ADD_SUCCESS_STORY'
  | 'EDIT_SUCCESS_STORY'
  | 'ADD_LESSON_LEARNED'
  | 'EDIT_LESSON_LEARNED';

export interface ModalDataAddDataPoint {
  indicator: Indicator; 
}

export interface ModalDataSuccessStory {
  story?: SuccessStory; // For editing
  projectId: string;
}

export interface ModalDataLessonLearned {
  lesson?: LessonLearned; // For editing
  projectId: string;
}


export interface ModalState {
  isOpen: boolean;
  type: ModalType | null;
  data?: Indicator | Project | ModalDataAddDataPoint | ModalDataSuccessStory | ModalDataLessonLearned | any; 
}

export interface Option {
  value: string | number;
  label:string;
}

// Ribbon Types
export type RibbonTabId = 
  | 'home' 
  | 'meal_workspace'
  | 'project_home'
  | 'frameworks' 
  | 'data_management' 
  | 'analysis_reporting' 
  | 'learning_collaboration' 
  | 'task_project_management' 
  | 'admin';

export type FeatureViewType =
  | 'indicator_dashboard' 
  | 'meal_workspace'
  | 'programme_flow_map'
  | 'pdf_studio'
  | 'meal_activity_tracker'
  | 'logframe_designer'
  | 'toc_designer'
  | 'results_framework_designer'
  | 'indicator_library' 
  | 'pirs_templates' 
  | 'indicator_version_control'
  | 'form_builder'
  | 'manage_forms'
  | 'form_templates' 
  | 'mobile_app_sync' 
  | 'import_data'
  | 'export_data' 
  | 'data_cleaning_tools' 
  | 'qualitative_documents'
  | 'qualitative_analysis'
  | 'indicator_tracking_table' 
  | 'view_dashboards'
  | 'edit_dashboards'
  | 'multi_project_dashboard' 
  | 'export_visuals' 
  | 'advanced_analytics_tools' 
  | 'ai_insights' 
  | 'generate_report'
  | 'report_templates' 
  | 'scheduled_reports'
  | 'project_map' 
  | 'map_layers' 
  | 'success_stories_repo' 
  | 'lessons_learned_tracker' 
  | 'recommendations_matrix' 
  | 'stakeholder_meetings' 
  | 'manage_users'
  | 'manage_roles'
  | 'my_tasks'
  | 'project_tasks' 
  | 'workflow_designer'
  | 'project_comments' 
  | 'share_center' 
  | 'notifications_config' 
  | 'task_manager_integrations' 
  | 'api_management' 
  | 'audit_trail' 
  | 'webhook_config'
  | 'backup_recovery_tools' 
  | 'localization_settings' 
  | 'external_system_integrations'
  | 'evaluation_management'
  | 'accountability_safeguarding'
  | 'risk_register'
  | 'form_submissions'
  | 'data_period_tracking'
  | 'datasets_workspace'
  | 'analysis_stats';


export interface RibbonButtonConfig {
  id: string;
  label: string;
  icon?: React.ReactElement<{ className?: string }>;
  onClick: () => void;
  disabled?: boolean;
  tooltip?: string;
}

export interface RibbonGroupConfig {
  id: string;
  title: string;
  buttons: RibbonButtonConfig[];
}

export interface RibbonTabConfig {
  id: RibbonTabId;
  title: string;
  groups: RibbonGroupConfig[];
  icon?: React.ReactElement<{ className?: string }>;
}

export interface ProjectWithIndicators extends Project {
  indicators: Indicator[];
}

// M&E Framework Data Types
export interface TheoryOfChangeFramework {
  id?: string; // Firestore document ID
  projectId: string;
  inputs: string; // Text block, items separated by newlines
  activities: string;
  outputs: string;
  outcomes: string;
  impact: string;
  assumptions?: string; 
  lastUpdated: string; // ISO date string
}

export interface LogFrameFramework {
  id?: string; // Firestore document ID
  projectId: string;
  goal: string;
  outcomes: string; 
  outputs: string;
  activities: string;
  goalIndicators: string;
  outcomeIndicators: string;
  outputIndicators: string;
  activityIndicators?: string; 
  goalMov: string; 
  outcomeMov: string;
  outputMov: string;
  activityMov?: string;
  goalAssumptions: string;
  outcomeAssumptions: string;
  outputAssumptions: string;
  activityAssumptions?: string;
  lastUpdated: string; // ISO date string
}

export interface ResultsChainFramework {
  id?: string; // Firestore document ID
  projectId: string;
  inputs: string;
  activities: string;
  outputs: string;
  shortTermOutcomes: string; 
  mediumTermOutcomes: string;
  longTermImpact: string; 
  lastUpdated: string; // ISO date string
}

export type FrameworkTemplateType = 'toc' | 'logframe' | 'results_chain';


// PIRS Template Types
export interface PirsField {
  id: string; // e.g., 'indicator_name', 'definition', 'baseline_value'
  label: string; // User-friendly label, e.g., "Indicator Name"
  placeholder?: string; // Placeholder text for input fields
  description?: string; // Guidance or explanation for the field
  fieldType: 'text' | 'textarea' | 'number' | 'date' | 'select'; // Type of input
  options?: Option[]; // For select type
  required?: boolean;
}

export interface PirsTemplate {
  id: string; // Unique ID for the template
  name: string; // Template name, e.g., "Standard Output Indicator PIRS"
  description: string; // Brief description of the template's purpose
  category: string; // e.g., "Output Indicators", "Outcome Indicators", "Process Indicators"
  fields: PirsField[];
}

// --- NEW MEAL DOMAIN MODELS ---

export interface Organisation {
  id: string;
  name: string;
  code: string;
  sector: string;
  country: string;
  currency: string;
  dateFormat: string;
  createdAt: string;
  logoUrl?: string;
  isDemo?: boolean;
}

export type UserRole = 
  | 'platform_admin' 
  | 'org_admin' 
  | 'project_manager' 
  | 'meal_officer' 
  | 'enumerator' 
  | 'reviewer' 
  | 'analyst' 
  | 'viewer';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  organisationId: string;
  activeProjectIds: string[];
}

export type FormFieldType = 
  | 'text' 
  | 'textarea' 
  | 'number' 
  | 'date' 
  | 'select' 
  | 'radio' 
  | 'checkbox' 
  | 'gps' 
  | 'photo' 
  | 'calculated';

export interface FormField {
  id: string;
  label: string;
  fieldType: FormFieldType;
  required: boolean;
  options?: string[]; // for select, radio, checkbox
  placeholder?: string;
  helpText?: string;
  minValue?: number;
  maxValue?: number;
  mappedIndicatorId?: string; // Links this field directly to an indicator
  // XLSForm Extended Metadata
  groupName?: string;
  relevant?: string;
  constraintExpr?: string;
  constraintMessage?: string;
  choiceListName?: string;
  translations?: Record<string, string>;
  questionName?: string;
}

export interface CollectionForm {
  id: string;
  projectId: string;
  title: string;
  description: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  fields: FormField[];
  createdAt: string;
  publishedAt?: string;
  targetSubmissions?: number;
  updatedAt?: string;
}

export interface FormSubmission {
  id: string;
  formId: string;
  projectId: string;
  enumeratorId: string;
  enumeratorName: string;
  submissionDate: string;
  data: Record<string, any>;
  status: 'draft' | 'submitted' | 'under_review' | 'approved' | 'returned';
  reviewNotes?: string;
  reviewerName?: string;
  approvedAt?: string;
  gpsLocation?: { latitude: number; longitude: number; accuracy?: number };
  // External Integration & Deduplication Metadata
  externalSource?: 'native' | 'external';
  externalSubmissionId?: string;
  externalVersionId?: string;
  rawPayload?: Record<string, any>;
  syncConflictStatus?: 'none' | 'upstream_modified' | 'upstream_deleted' | 'resolved';
  externalModifiedAt?: string;
}

export interface DataQualityIssue {
  id: string;
  recordId: string;
  indicatorId?: string;
  field: string;
  value: any;
  severity: 'warning' | 'error';
  message: string;
  checkType: 'outlier' | 'missing' | 'duplicate' | 'range';
  status: 'flagged' | 'corrected' | 'approved';
  correctedValue?: any;
  justification?: string;
  timestamp: string;
}

export interface RiskItem {
  id: string;
  projectId: string;
  title: string;
  category: 'Financial' | 'Operational' | 'Security' | 'Contextual' | 'Environmental' | 'Safeguarding';
  likelihood: number; // 1-5
  impact: number;     // 1-5
  rating: number;     // likelihood * impact
  earlyWarningIndicator?: string;
  mitigation: string;
  owner: string;
  status: 'active' | 'mitigated' | 'closed';
  reviewDate: string;
}

export interface AccountabilityComplaint {
  id: string;
  projectId: string;
  referenceCode: string;
  category: 'Service Delivery' | 'Staff Conduct' | 'Fraud/Corruption' | 'Safeguarding' | 'Feedback';
  channel: 'Helpline' | 'Suggestion Box' | 'Community Meeting' | 'Digital Portal' | 'Project Feedback Board';
  isAnonymous: boolean;
  complainantName?: string;
  complainantContact?: string;
  description: string;
  isSafeguardingSensitive: boolean;
  status: 'received' | 'under_investigation' | 'resolved' | 'closed';
  assignedTo: string;
  dateReceived: string;
  resolutionSummary?: string;
  resolvedAt?: string;
}

export interface Evaluation {
  id: string;
  projectId: string;
  title: string;
  type: 'baseline' | 'midterm' | 'endline' | 'impact' | 'thematic';
  status: 'planned' | 'in_progress' | 'completed';
  leadEvaluator: string;
  budget?: number;
  criteria: string[]; // OECD DAC: Relevance, Coherence, Effectiveness, Efficiency, Impact, Sustainability
  keyFindings: string;
  recommendations: string[];
  startDate: string;
  endDate: string;
  reportUrl?: string;
}

export interface MealReport {
  id: string;
  projectId: string;
  title: string;
  reportType: 'monthly' | 'quarterly' | 'annual' | 'donor' | 'custom';
  reportingPeriod: string;
  executiveSummary: string;
  indicatorSnapshots: Array<{
    indicatorId: string;
    indicatorName: string;
    targetValue: string | number;
    actualValue: string | number;
    achievementPct: number;
    status: IndicatorStatus;
  }>;
  findings: string;
  status: 'draft' | 'approved';
  approvedBy?: string;
  createdAt: string;
  confidentialityLabel?: string;
  evaluationIds?: string[];
}

export interface AuditLog {
  id: string;
  organisationId: string;
  projectId?: string;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  timestamp: string;
}

export interface GeoSite {
  id: string;
  projectId: string;
  name: string;
  type: 'health_facility' | 'school' | 'community_center' | 'water_point' | 'distribution_hub';
  district: string;
  latitude: number;
  longitude: number;
  beneficiariesTargeted: number;
  indicatorsMeasured: string[];
}

// ==================== V2 WORKSPACE, TRACKER & VERSIONING MODELS ====================

export type ObjectiveLevel = 'goal' | 'impact' | 'outcome' | 'output' | 'activity';

export interface ProjectObjective {
  id: string;
  projectId: string;
  parentObjectiveId?: string;
  level: ObjectiveLevel;
  code?: string;
  title: string;
  description: string;
  responsibleUser?: string;
  orderIndex: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface FormQuestionIndicatorLink {
  id: string;
  projectId: string;
  formId: string;
  questionId: string;
  questionName: string;
  questionLabel: string;
  indicatorId: string;
  aggregationRule?: string;
  createdAt?: string;
}

export type MealActivityType = 'monitoring' | 'data_collection' | 'dqa' | 'evaluation' | 'reporting' | 'learning';
export type MealActivityPriority = 'Low' | 'Medium' | 'High' | 'Critical';
export type MealActivityStatus = 'Not started' | 'In progress' | 'Completed' | 'Delayed' | 'Cancelled';

export interface MealActivity {
  id: string;
  organisationId: string;
  projectId: string;
  indicatorId?: string;
  evaluationId?: string;
  objectiveId?: string;
  title: string;
  description: string;
  activityType: MealActivityType;
  assignedToId?: string;
  assignedToName: string;
  startDate: string;
  dueDate: string;
  priority: MealActivityPriority;
  status: MealActivityStatus;
  completionNotes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type DocumentVersionEntityType =
  | 'theory_of_change'
  | 'logical_framework'
  | 'results_chain'
  | 'indicator'
  | 'collection_form'
  | 'evaluation'
  | 'meal_report';

export interface DocumentVersion {
  id: string;
  organisationId: string;
  projectId?: string;
  entityType: DocumentVersionEntityType;
  entityId: string;
  versionNumber: number;
  authorId: string;
  authorName: string;
  changeSummary: string;
  snapshotData: Record<string, any>;
  restoredFromVersionId?: string;
  createdAt: string;
}

export interface DataQualityAssessmentRecord {
  id: string;
  projectId: string;
  indicatorId?: string;
  dataPointId?: string;
  submissionId?: string;
  checkType: string;
  severity: 'warning' | 'error';
  status: 'flagged' | 'corrected' | 'approved' | 'dismissed';
  findings: string;
  resolutionNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt?: string;
}

export interface WorkspaceOverviewMetrics {
  activeProjects: number;
  totalProjects: number;
  totalIndicators: number;
  totalForms: number;
  totalSubmissions: number;
  totalEvaluations: number;
  totalReports: number;
  pendingApprovals: number;
  overdueActivities: number;
}

export type PdfExportOptionType =
  | 'complete_project_dossier'
  | 'selected_project_documents'
  | 'theory_of_change'
  | 'logical_framework'
  | 'results_chain'
  | 'indicator_reference_sheets'
  | 'evaluation_reports'
  | 'data_quality_reports'
  | 'performance_reports'
  | 'organisation_meal_overview';

export interface PdfExportConfig {
  exportType: PdfExportOptionType;
  organisationId: string;
  projectId?: string;
  selectedSections?: Array<
    | 'overview'
    | 'objectives'
    | 'toc'
    | 'logframe'
    | 'results_chain'
    | 'programme_flow'
    | 'indicators_pirs'
    | 'baselines_targets'
    | 'forms_submissions'
    | 'dqa'
    | 'evaluations'
    | 'risks'
    | 'stories_lessons'
    | 'reports'
    | 'activities'
  >;
  orientation?: 'portrait' | 'landscape' | 'auto';
  confidentialityLabel: 'INTERNAL USE ONLY' | 'CONFIDENTIAL — DONOR & PARTNER' | 'PUBLIC / EXTERNAL BRIEF' | 'RESTRICTED — SAFEGUARDING';
  includeCharts?: boolean;
  includeFlowDiagram?: boolean;
}

// ==================== V3 FLEXIBLE WORKSPACE, PERIOD TRACKING & DATASETS ====================

export type TocNodeType =
  | 'problem'
  | 'input'
  | 'activity'
  | 'output'
  | 'outcome'
  | 'impact'
  | 'assumption'
  | 'custom';

export interface TocGraphNodeData {
  label: string;
  description?: string;
  nodeType: TocNodeType;
  color?: string;
  [key: string]: unknown;
}

export interface TocGraphNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: TocGraphNodeData;
}

export interface TocGraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
  animated?: boolean;
  data?: {
    assumptionNote?: string;
    [key: string]: unknown;
  };
}

export interface TocGraph {
  nodes: TocGraphNode[];
  edges: TocGraphEdge[];
}

export interface LogframeItem {
  id: string;
  projectId: string;
  parentId: string | null;
  levelType: string;
  title: string;
  description: string;
  assumptions: string;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ReportingPeriod {
  id: string;
  projectId: string;
  name: string;
  startDate?: string | null;
  endDate?: string | null;
  sortOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export type IndicatorEntryStatus = 'on_track' | 'at_risk' | 'achieved' | 'pivoted_stopped';

export interface IndicatorEntry {
  id: string;
  indicatorId: string;
  reportingPeriodId: string;
  actualValue: number | null;
  status: IndicatorEntryStatus;
  qualitativeNote: string;
  createdAt?: string;
  updatedAt?: string;
}

export type DatasetSourceType = 'manual' | 'csv_upload' | 'google_sheets';

export type DatasetColumnType = 'text' | 'number' | 'date' | 'categorical' | 'boolean' | 'formula';

export interface DatasetColumnSchema {
  key: string;
  label: string;
  type: DatasetColumnType;
  formulaExpression?: string;
}

export interface Dataset {
  id: string;
  projectId: string;
  name: string;
  sourceType: DatasetSourceType;
  columnsSchema: DatasetColumnSchema[];
  createdAt?: string;
  updatedAt?: string;
}

export interface DatasetRow {
  id: string;
  datasetId: string;
  reportingPeriodId?: string | null;
  rowData: Record<string, any>;
  createdAt?: string;
  updatedAt?: string;
}

export type DatasetAnomalyType =
  | 'outlier_mild'
  | 'outlier_extreme'
  | 'type_mismatch'
  | 'missing_spike'
  | 'duplicate_row';

export type DatasetAnomalySeverity = 'info' | 'warning' | 'critical';

export type DatasetAnomalyStatus = 'open' | 'verified_ignored' | 'resolved';

export interface DatasetAnomaly {
  id: string;
  datasetId: string;
  rowId: string | null;
  columnKey: string;
  anomalyType: DatasetAnomalyType;
  severity: DatasetAnomalySeverity;
  message: string;
  status: DatasetAnomalyStatus;
  createdAt?: string;
  updatedAt?: string;
}

export interface IndicatorPeriodAnomalyAlert {
  indicatorId: string;
  indicatorName: string;
  reportingPeriodId: string;
  reportingPeriodName: string;
  previousPeriodName: string;
  previousValue: number;
  currentValue: number;
  percentChange: number;
  message: string;
}

export type DatasetAggregationType =
  | 'count'
  | 'sum'
  | 'average'
  | 'median'
  | 'pct_meeting_condition';

export type DatasetConditionOperator = '>=' | '>' | '<=' | '<' | '=' | '!=';

export type DatasetBlankHandling = 'exclude' | 'include_in_denominator';

export interface IndicatorDatasetMappingConfig {
  aggregationType: DatasetAggregationType;
  targetColumn?: string;
  periodColumn?: string;
  conditionOperator?: DatasetConditionOperator;
  conditionValue?: string | number;
  blankHandling?: DatasetBlankHandling;
  disaggregationCols: string[];
}

export interface IndicatorDatasetMapping {
  id: string;
  indicatorId: string;
  datasetId: string;
  config: IndicatorDatasetMappingConfig;
  createdAt?: string;
  updatedAt?: string;
}

// ==================== V6 FIELD DATA COLLECTION & QUESTIONNAIRE STUDIO ====================

export type QuestionnaireStatus = 'draft' | 'active' | 'archived';

export type QuestionnaireQuestionType =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'decimal'
  | 'age'
  | 'year'
  | 'date'
  | 'email'
  | 'phone'
  | 'single_choice'
  | 'multiple_choice'
  | 'multiple_choice_grid'
  | 'rating'
  | 'gps'
  | 'image'
  | 'audio';

export type OptionRouteAction = 'next' | 'section' | 'question' | 'end_early';

export interface OptionRouteRule {
  action: OptionRouteAction;
  targetId?: string;
}

export interface GridRowDefinition {
  id: string;
  key: string;
  label: string;
}

export type SkipLogicOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'greater_than'
  | 'less_than'
  | 'is_answered'
  | 'is_empty';

export interface SkipLogicCondition {
  id: string;
  sourceQuestionId: string;
  operator: SkipLogicOperator;
  value?: string | number | boolean;
}

export interface SkipLogicGroup {
  enabled: boolean;
  matchType: 'all' | 'any';
  conditions: SkipLogicCondition[];
}

export interface QuestionValidationRules {
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  integerOnly?: boolean;
  regexPattern?: string;
  regexMessage?: string;
  softWarningMin?: number;
  softWarningMax?: number;
  softWarningMessage?: string;
  mustBeOnOrAfterQuestionId?: string;
  mustBeOnOrBeforeQuestionId?: string;
  smartRuleTag?: 'age' | 'year' | 'birth_year' | 'email' | 'phone' | 'percentage' | 'custom';
}

export interface QuestionnaireQuestion {
  id: string;
  key: string; // clean machine key for CSV/Data Sheets
  label: string;
  type: QuestionnaireQuestionType;
  required: boolean;
  helperText?: string;
  placeholder?: string;
  options?: string[]; // for single_choice / multiple_choice
  displayVariant?: 'radio' | 'dropdown'; // for single_choice
  enableOptionRouting?: boolean; // Google-Forms-style jump / early-end per option
  optionRouting?: Record<string, OptionRouteRule>;
  gridRows?: GridRowDefinition[]; // for multiple_choice_grid
  gridColumns?: string[]; // for multiple_choice_grid
  allowMultiplePerRow?: boolean; // checkbox grid mode
  requireResponsePerRow?: boolean; // require one choice per row
  limitOneResponsePerColumn?: boolean; // limit each column to at most 1 row
  ratingMax?: number; // default 5 for rating
  validation?: QuestionValidationRules;
  skipLogic?: SkipLogicGroup;
  mappedIndicatorId?: string;
}

export interface QuestionnaireSection {
  id: string;
  title: string;
  description?: string;
  questions: QuestionnaireQuestion[];
  skipLogic?: SkipLogicGroup;
}

export interface QuestionnaireSchema {
  sections: QuestionnaireSection[];
}

export interface QuestionnaireSettings {
  capture_gps: boolean;
  min_expected_seconds_per_question: number;
  flag_odd_hours: boolean;
  odd_hours_start?: number; // 0-23, default 23
  odd_hours_end?: number; // 0-23, default 5
  allow_duplicate_gps: boolean;
  gps_low_accuracy_threshold_meters?: number; // default 50
  gps_cluster_radius_meters?: number; // default 15
  gps_cluster_window_minutes?: number; // default 10
  require_collector_name?: boolean;
}

export interface Questionnaire {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: QuestionnaireStatus;
  schema: QuestionnaireSchema;
  settings: QuestionnaireSettings;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type SubmissionFlagType =
  | 'TOO_FAST'
  | 'GPS_MISSING'
  | 'GPS_LOW_ACCURACY'
  | 'GPS_DUPLICATE_CLUSTER'
  | 'ODD_HOURS'
  | 'STRAIGHT_LINING';

export type SubmissionFlagSeverity = 'warning' | 'critical';

export interface SubmissionFlag {
  id: string;
  submissionId: string;
  flagType: SubmissionFlagType;
  severity: SubmissionFlagSeverity;
  message: string;
  resolved: boolean;
  createdAt?: string;
}

export type StudioSubmissionReviewStatus = 'pending' | 'approved' | 'flagged' | 'rejected';

export interface GpsCoordinateAnswer {
  lat: number;
  lng: number;
  accuracy?: number;
  capturedAt?: string;
}

export interface StudioFormSubmission {
  id: string;
  questionnaireId: string;
  projectId: string;
  submittedBy?: string | null;
  collectorName: string;
  answers: Record<string, any>;
  startedAt: string;
  submittedAt: string;
  durationSeconds: number;
  gpsLat?: number | null;
  gpsLng?: number | null;
  gpsAccuracyMeters?: number | null;
  collectedOffline: boolean;
  syncedAt?: string | null;
  reviewStatus: StudioSubmissionReviewStatus;
  terminatedEarly?: boolean;
  terminationReason?: string | null;
  flags?: SubmissionFlag[];
}
