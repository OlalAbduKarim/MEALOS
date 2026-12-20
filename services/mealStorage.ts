import { 
  Organisation, UserProfile, UserRole, Project, Indicator, DataPoint, 
  CollectionForm, FormSubmission, RiskItem, AccountabilityComplaint, 
  Evaluation, MealReport, AuditLog, GeoSite, SuccessStory, LessonLearned,
  IndicatorDataType, TheoryOfChangeFramework, LogFrameFramework, ResultsChainFramework
} from '../types';

const STORAGE_KEYS = {
  ORGANISATIONS: 'meal_organisations',
  CURRENT_ORG_ID: 'meal_current_org_id',
  CURRENT_ROLE: 'meal_current_role',
  PROJECTS: 'me_tracker_projects_list',
  INDICATORS: 'me_tracker_indicators',
  DATA_POINTS: 'me_tracker_data_points',
  FORMS: 'meal_collection_forms',
  SUBMISSIONS: 'meal_form_submissions',
  RISKS: 'meal_risk_register',
  COMPLAINTS: 'meal_accountability_complaints',
  EVALUATIONS: 'meal_evaluations',
  REPORTS: 'meal_reports',
  AUDIT_LOGS: 'meal_audit_logs',
  GEO_SITES: 'meal_geo_sites',
  SUCCESS_STORIES: 'me_tracker_success_stories',
  LESSONS_LEARNED: 'me_tracker_lessons_learned',
  THEORY_OF_CHANGE: 'me_tracker_toc',
  LOGFRAME: 'me_tracker_logframe',
  RESULTS_CHAIN: 'me_tracker_results_chain'
};

// Initial Seed Organisations (Empty by default - genuine database records only)
export const DEFAULT_ORGANISATIONS: Organisation[] = [];

// Zero Mock/Seed Data Policy — all records must come strictly from user entries in IndexedDB/Supabase.
export const SEED_FORMS: CollectionForm[] = [];
export const SEED_SUBMISSIONS: FormSubmission[] = [];
export const SEED_RISKS: RiskItem[] = [];
export const SEED_COMPLAINTS: AccountabilityComplaint[] = [];
export const SEED_EVALUATIONS: Evaluation[] = [];
export const SEED_GEO_SITES: GeoSite[] = [];
export const SEED_REPORTS: MealReport[] = [];

class MemoryStorage {
  private store: Record<string, string> = {};
  getItem(key: string): string | null {
    return this.store[key] ?? null;
  }
  setItem(key: string, value: string): void {
    this.store[key] = value;
  }
  removeItem(key: string): void {
    delete this.store[key];
  }
  clear(): void {
    this.store = {};
  }
}

const memoryStorage = new MemoryStorage();
export const getSafeStorage = () => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch (e) {
    // Ignore and fallback
  }
  return memoryStorage;
};

class MealStorageService {
  private get<T>(key: string, defaultValue: T): T {
    try {
      const storage = getSafeStorage();
      const item = storage.getItem(key);
      if (!item) return defaultValue;
      return JSON.parse(item);
    } catch (e) {
      console.warn(`Error reading key ${key} from storage:`, e);
      return defaultValue;
    }
  }

  private set<T>(key: string, value: T): void {
    try {
      const storage = getSafeStorage();
      storage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn(`Error writing key ${key} to storage:`, e);
    }
  }

  // Organisations
  getOrganisations(): Organisation[] {
    return this.get<Organisation[]>(STORAGE_KEYS.ORGANISATIONS, []);
  }

  saveOrganisation(org: Organisation): void {
    const orgs = this.getOrganisations();
    const existingIndex = orgs.findIndex(o => o.id === org.id);
    if (existingIndex >= 0) {
      orgs[existingIndex] = org;
    } else {
      orgs.push(org);
    }
    this.set(STORAGE_KEYS.ORGANISATIONS, orgs);
    this.logAudit(org.id, undefined, 'Organisation Configured', 'Organisation', org.id, `Saved organization ${org.name}`);
  }

  getActiveOrganisationId(): string {
    const storage = getSafeStorage();
    const saved = storage.getItem(STORAGE_KEYS.CURRENT_ORG_ID);
    if (saved) return saved;
    const orgs = this.getOrganisations();
    const defaultId = orgs[0]?.id || '';
    if (defaultId) {
      this.setActiveOrganisationId(defaultId);
    }
    return defaultId;
  }

  setActiveOrganisationId(orgId: string): void {
    const storage = getSafeStorage();
    storage.setItem(STORAGE_KEYS.CURRENT_ORG_ID, orgId);
  }

  // Role persona switcher
  getActiveRole(): UserRole {
    const storage = getSafeStorage();
    return (storage.getItem(STORAGE_KEYS.CURRENT_ROLE) as UserRole) || 'meal_officer';
  }

  setActiveRole(role: UserRole): void {
    const storage = getSafeStorage();
    storage.setItem(STORAGE_KEYS.CURRENT_ROLE, role);
  }

  // Projects
  getProjects(organisationId?: string): Project[] {
    const orgId = organisationId || this.getActiveOrganisationId();
    const projects = this.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
    return orgId ? projects.filter(p => !p.organisationId || p.organisationId === orgId) : projects;
  }

  saveProject(project: Project): void {
    const projects = this.get<Project[]>(STORAGE_KEYS.PROJECTS, []);
    const idx = projects.findIndex(p => p.id === project.id);
    if (idx >= 0) {
      projects[idx] = project;
    } else {
      projects.unshift(project);
    }
    this.set(STORAGE_KEYS.PROJECTS, projects);
    this.logAudit(project.organisationId || this.getActiveOrganisationId(), project.id, 'Project Saved', 'Project', project.id, `Saved project ${project.name}`);
  }

  deleteProject(projectId: string): void {
    const projects = this.get<Project[]>(STORAGE_KEYS.PROJECTS, []).filter(p => p.id !== projectId);
    this.set(STORAGE_KEYS.PROJECTS, projects);
    const indicators = this.get<Indicator[]>(STORAGE_KEYS.INDICATORS, []).filter(i => i.projectId !== projectId);
    this.set(STORAGE_KEYS.INDICATORS, indicators);
    this.logAudit(this.getActiveOrganisationId(), projectId, 'Project Deleted', 'Project', projectId, 'Deleted project and associated records');
  }

  // Indicators
  getIndicators(projectId?: string): Indicator[] {
    const indicators = this.get<Indicator[]>(STORAGE_KEYS.INDICATORS, []);
    return projectId ? indicators.filter(i => i.projectId === projectId) : indicators;
  }

  saveIndicator(indicator: Indicator): void {
    const indicators = this.get<Indicator[]>(STORAGE_KEYS.INDICATORS, []);
    const idx = indicators.findIndex(i => i.id === indicator.id);
    if (idx >= 0) {
      indicators[idx] = indicator;
    } else {
      indicators.push(indicator);
    }
    this.set(STORAGE_KEYS.INDICATORS, indicators);
    this.logAudit(this.getActiveOrganisationId(), indicator.projectId, 'Indicator Saved', 'Indicator', indicator.id, `Saved indicator ${indicator.name}`);
  }

  deleteIndicator(indicatorId: string): void {
    const indicators = this.get<Indicator[]>(STORAGE_KEYS.INDICATORS, []).filter(i => i.id !== indicatorId);
    this.set(STORAGE_KEYS.INDICATORS, indicators);
    const dataPoints = this.get<DataPoint[]>(STORAGE_KEYS.DATA_POINTS, []).filter(d => d.indicatorId !== indicatorId);
    this.set(STORAGE_KEYS.DATA_POINTS, dataPoints);
    this.logAudit(this.getActiveOrganisationId(), undefined, 'Indicator Deleted', 'Indicator', indicatorId, 'Deleted indicator and related data points');
  }

  // Data Points
  getDataPoints(indicatorId?: string): DataPoint[] {
    const dataPoints = this.get<DataPoint[]>(STORAGE_KEYS.DATA_POINTS, []);
    return indicatorId ? dataPoints.filter(d => d.indicatorId === indicatorId) : dataPoints;
  }

  saveDataPoint(dataPoint: DataPoint): void {
    const dataPoints = this.get<DataPoint[]>(STORAGE_KEYS.DATA_POINTS, []);
    const idx = dataPoints.findIndex(d => d.id === dataPoint.id);
    if (idx >= 0) {
      dataPoints[idx] = dataPoint;
    } else {
      dataPoints.push(dataPoint);
    }
    this.set(STORAGE_KEYS.DATA_POINTS, dataPoints);
    this.logAudit(this.getActiveOrganisationId(), undefined, 'DataPoint Saved', 'DataPoint', dataPoint.id, `Value: ${dataPoint.actualValue}`);
  }

  deleteDataPoint(dataPointId: string): void {
    const dataPoints = this.get<DataPoint[]>(STORAGE_KEYS.DATA_POINTS, []).filter(d => d.id !== dataPointId);
    this.set(STORAGE_KEYS.DATA_POINTS, dataPoints);
    this.logAudit(this.getActiveOrganisationId(), undefined, 'DataPoint Deleted', 'DataPoint', dataPointId, 'Deleted data point');
  }

  // Forms
  getForms(projectId?: string): CollectionForm[] {
    const forms = this.get<CollectionForm[]>(STORAGE_KEYS.FORMS, []);
    return projectId ? forms.filter(f => f.projectId === projectId) : forms;
  }

  saveForm(form: CollectionForm): void {
    const forms = this.get<CollectionForm[]>(STORAGE_KEYS.FORMS, []);
    const existingIdx = forms.findIndex(f => f.id === form.id);
    if (existingIdx >= 0) {
      forms[existingIdx] = form;
    } else {
      forms.unshift(form);
    }
    this.set(STORAGE_KEYS.FORMS, forms);
    this.logAudit(this.getActiveOrganisationId(), form.projectId, 'Form Saved', 'CollectionForm', form.id, `Saved form ${form.title}`);
  }

  deleteForm(formId: string): void {
    const forms = this.getForms().filter(f => f.id !== formId);
    this.set(STORAGE_KEYS.FORMS, forms);
  }

  // Form Submissions
  getSubmissions(projectId?: string): FormSubmission[] {
    const submissions = this.get<FormSubmission[]>(STORAGE_KEYS.SUBMISSIONS, []);
    return projectId ? submissions.filter(s => s.projectId === projectId) : submissions;
  }

  saveSubmission(submission: FormSubmission): void {
    const submissions = this.get<FormSubmission[]>(STORAGE_KEYS.SUBMISSIONS, []);
    const existingIdx = submissions.findIndex(s => s.id === submission.id);
    if (existingIdx >= 0) {
      submissions[existingIdx] = submission;
    } else {
      submissions.unshift(submission);
    }
    this.set(STORAGE_KEYS.SUBMISSIONS, submissions);
    this.logAudit(this.getActiveOrganisationId(), submission.projectId, 'Submission Recorded', 'FormSubmission', submission.id, `Status: ${submission.status}`);
  }

  updateSubmissionStatus(submissionId: string, status: FormSubmission['status'], reviewNotes?: string, reviewerName?: string): void {
    const submissions = this.getSubmissions();
    const sub = submissions.find(s => s.id === submissionId);
    if (sub) {
      sub.status = status;
      if (reviewNotes !== undefined) sub.reviewNotes = reviewNotes;
      if (reviewerName !== undefined) sub.reviewerName = reviewerName;
      if (status === 'approved') sub.approvedAt = new Date().toISOString();
      this.set(STORAGE_KEYS.SUBMISSIONS, submissions);
      this.logAudit(this.getActiveOrganisationId(), sub.projectId, `Submission ${status.toUpperCase()}`, 'FormSubmission', sub.id, reviewNotes || `Review completed by ${reviewerName || 'Reviewer'}`);
    }
  }

  // Risks
  getRisks(projectId?: string): RiskItem[] {
    const risks = this.get<RiskItem[]>(STORAGE_KEYS.RISKS, []);
    return projectId ? risks.filter(r => r.projectId === projectId) : risks;
  }

  saveRisk(risk: RiskItem): void {
    const risks = this.get<RiskItem[]>(STORAGE_KEYS.RISKS, []);
    const idx = risks.findIndex(r => r.id === risk.id);
    if (idx >= 0) {
      risks[idx] = risk;
    } else {
      risks.unshift(risk);
    }
    this.set(STORAGE_KEYS.RISKS, risks);
    this.logAudit(this.getActiveOrganisationId(), risk.projectId, 'Risk Registered/Updated', 'RiskItem', risk.id, `${risk.title} (Rating: ${risk.rating})`);
  }

  deleteRisk(riskId: string): void {
    const risks = this.getRisks().filter(r => r.id !== riskId);
    this.set(STORAGE_KEYS.RISKS, risks);
  }

  // Accountability & Complaints
  getComplaints(projectId?: string): AccountabilityComplaint[] {
    const complaints = this.get<AccountabilityComplaint[]>(STORAGE_KEYS.COMPLAINTS, []);
    return projectId ? complaints.filter(c => c.projectId === projectId) : complaints;
  }

  saveComplaint(complaint: AccountabilityComplaint): void {
    const complaints = this.get<AccountabilityComplaint[]>(STORAGE_KEYS.COMPLAINTS, []);
    const idx = complaints.findIndex(c => c.id === complaint.id);
    if (idx >= 0) {
      complaints[idx] = complaint;
    } else {
      complaints.unshift(complaint);
    }
    this.set(STORAGE_KEYS.COMPLAINTS, complaints);
    this.logAudit(this.getActiveOrganisationId(), complaint.projectId, 'Complaint Logged/Updated', 'AccountabilityComplaint', complaint.id, `Ref: ${complaint.referenceCode}`);
  }

  // Evaluations
  getEvaluations(projectId?: string): Evaluation[] {
    const evals = this.get<Evaluation[]>(STORAGE_KEYS.EVALUATIONS, []);
    return projectId ? evals.filter(e => e.projectId === projectId) : evals;
  }

  saveEvaluation(evaluation: Evaluation): void {
    const evals = this.get<Evaluation[]>(STORAGE_KEYS.EVALUATIONS, []);
    const idx = evals.findIndex(e => e.id === evaluation.id);
    if (idx >= 0) {
      evals[idx] = evaluation;
    } else {
      evals.unshift(evaluation);
    }
    this.set(STORAGE_KEYS.EVALUATIONS, evals);
    this.logAudit(this.getActiveOrganisationId(), evaluation.projectId, 'Evaluation Recorded', 'Evaluation', evaluation.id, evaluation.title);
  }

  // Reports
  getReports(projectId?: string): MealReport[] {
    const reports = this.get<MealReport[]>(STORAGE_KEYS.REPORTS, []);
    return projectId ? reports.filter(r => r.projectId === projectId) : reports;
  }

  saveReport(report: MealReport): void {
    const reports = this.get<MealReport[]>(STORAGE_KEYS.REPORTS, []);
    const idx = reports.findIndex(r => r.id === report.id);
    if (idx >= 0) {
      reports[idx] = report;
    } else {
      reports.unshift(report);
    }
    this.set(STORAGE_KEYS.REPORTS, reports);
    this.logAudit(this.getActiveOrganisationId(), report.projectId, 'MEAL Report Generated', 'MealReport', report.id, `${report.title} (${report.status})`);
  }

  // Geo Sites
  getGeoSites(projectId?: string): GeoSite[] {
    const sites = this.get<GeoSite[]>(STORAGE_KEYS.GEO_SITES, []);
    return projectId ? sites.filter(s => s.projectId === projectId) : sites;
  }

  // Audit Logs
  getAuditLogs(organisationId?: string, projectId?: string): AuditLog[] {
    const logs = this.get<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, []);
    return logs.filter(l => {
      if (organisationId && l.organisationId !== organisationId) return false;
      if (projectId && l.projectId && l.projectId !== projectId) return false;
      return true;
    });
  }

  logAudit(organisationId: string, projectId: string | undefined, action: string, entityType: string, entityId: string, details: string): void {
    const logs = this.get<AuditLog[]>(STORAGE_KEYS.AUDIT_LOGS, []);
    const newLog: AuditLog = {
      id: `audit_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      organisationId,
      projectId,
      actorName: 'Active User',
      actorRole: this.getActiveRole(),
      action,
      entityType,
      entityId,
      details,
      timestamp: new Date().toISOString()
    };
    logs.unshift(newLog);
    // Keep last 300 logs
    this.set(STORAGE_KEYS.AUDIT_LOGS, logs.slice(0, 300));
  }

  // Frameworks: Theory of Change, LogFrame, Results Chain
  getTheoryOfChange(projectId: string): TheoryOfChangeFramework | null {
    const list = this.get<TheoryOfChangeFramework[]>(STORAGE_KEYS.THEORY_OF_CHANGE, []);
    return list.find(t => t.projectId === projectId) || null;
  }

  saveTheoryOfChange(data: TheoryOfChangeFramework): void {
    const list = this.get<TheoryOfChangeFramework[]>(STORAGE_KEYS.THEORY_OF_CHANGE, []);
    const idx = list.findIndex(t => t.projectId === data.projectId);
    if (idx >= 0) {
      list[idx] = data;
    } else {
      list.push(data);
    }
    this.set(STORAGE_KEYS.THEORY_OF_CHANGE, list);
    this.logAudit(this.getActiveOrganisationId(), data.projectId, 'Updated Theory of Change', 'TheoryOfChange', data.id || 'toc', 'Saved ToC framework structure');
  }

  getLogFrame(projectId: string): LogFrameFramework | null {
    const list = this.get<LogFrameFramework[]>(STORAGE_KEYS.LOGFRAME, []);
    return list.find(l => l.projectId === projectId) || null;
  }

  saveLogFrame(data: LogFrameFramework): void {
    const list = this.get<LogFrameFramework[]>(STORAGE_KEYS.LOGFRAME, []);
    const idx = list.findIndex(l => l.projectId === data.projectId);
    if (idx >= 0) {
      list[idx] = data;
    } else {
      list.push(data);
    }
    this.set(STORAGE_KEYS.LOGFRAME, list);
    this.logAudit(this.getActiveOrganisationId(), data.projectId, 'Updated Logical Framework', 'LogFrame', data.id || 'logframe', 'Saved Logical Framework matrix');
  }

  getResultsChain(projectId: string): ResultsChainFramework | null {
    const list = this.get<ResultsChainFramework[]>(STORAGE_KEYS.RESULTS_CHAIN, []);
    return list.find(r => r.projectId === projectId) || null;
  }

  saveResultsChain(data: ResultsChainFramework): void {
    const list = this.get<ResultsChainFramework[]>(STORAGE_KEYS.RESULTS_CHAIN, []);
    const idx = list.findIndex(r => r.projectId === data.projectId);
    if (idx >= 0) {
      list[idx] = data;
    } else {
      list.push(data);
    }
    this.set(STORAGE_KEYS.RESULTS_CHAIN, list);
    this.logAudit(this.getActiveOrganisationId(), data.projectId, 'Updated Results Chain', 'ResultsChain', data.id || 'results_chain', 'Saved Results Chain hierarchy');
  }

  // Success Stories
  getSuccessStories(projectId?: string): SuccessStory[] {
    const stories = this.get<SuccessStory[]>(STORAGE_KEYS.SUCCESS_STORIES, []);
    return projectId ? stories.filter(s => s.projectId === projectId) : stories;
  }

  saveSuccessStory(story: SuccessStory): void {
    const stories = this.get<SuccessStory[]>(STORAGE_KEYS.SUCCESS_STORIES, []);
    const idx = stories.findIndex(s => s.id === story.id);
    if (idx >= 0) {
      stories[idx] = story;
    } else {
      stories.unshift(story);
    }
    this.set(STORAGE_KEYS.SUCCESS_STORIES, stories);
    this.logAudit(this.getActiveOrganisationId(), story.projectId, 'Success Story Saved', 'SuccessStory', story.id, story.title);
  }

  deleteSuccessStory(storyId: string): void {
    const stories = this.get<SuccessStory[]>(STORAGE_KEYS.SUCCESS_STORIES, []);
    const target = stories.find(s => s.id === storyId);
    this.set(STORAGE_KEYS.SUCCESS_STORIES, stories.filter(s => s.id !== storyId));
    if (target) {
      this.logAudit(this.getActiveOrganisationId(), target.projectId, 'Success Story Deleted', 'SuccessStory', storyId, target.title);
    }
  }

  // Lessons Learned
  getLessonsLearned(projectId?: string): LessonLearned[] {
    const lessons = this.get<LessonLearned[]>(STORAGE_KEYS.LESSONS_LEARNED, []);
    return projectId ? lessons.filter(l => l.projectId === projectId) : lessons;
  }

  saveLessonLearned(lesson: LessonLearned): void {
    const lessons = this.get<LessonLearned[]>(STORAGE_KEYS.LESSONS_LEARNED, []);
    const idx = lessons.findIndex(l => l.id === lesson.id);
    if (idx >= 0) {
      lessons[idx] = lesson;
    } else {
      lessons.unshift(lesson);
    }
    this.set(STORAGE_KEYS.LESSONS_LEARNED, lessons);
    this.logAudit(this.getActiveOrganisationId(), lesson.projectId, 'Lesson Learned Saved', 'LessonLearned', lesson.id, lesson.title);
  }

  deleteLessonLearned(lessonId: string): void {
    const lessons = this.get<LessonLearned[]>(STORAGE_KEYS.LESSONS_LEARNED, []);
    const target = lessons.find(l => l.id === lessonId);
    this.set(STORAGE_KEYS.LESSONS_LEARNED, lessons.filter(l => l.id !== lessonId));
    if (target) {
      this.logAudit(this.getActiveOrganisationId(), target.projectId, 'Lesson Learned Deleted', 'LessonLearned', lessonId, target.title);
    }
  }
}

export const mealStorage = new MealStorageService();
