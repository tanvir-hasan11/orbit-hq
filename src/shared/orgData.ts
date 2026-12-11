import type {
  DepartmentConfig,
  DepartmentId,
  EmployeeAppearance,
  EmployeeRecord,
  GridPoint,
} from './types.ts';

export const OFFICE_GRID_WIDTH = 42;
export const OFFICE_GRID_HEIGHT = 34;

// Central Glass Executive Conference Room (grid center)
export const CONFERENCE_ROOM = {
  minX: 16,
  minY: 13,
  maxX: 25,
  maxY: 20,
  center: { gx: 20, gy: 16 } as GridPoint,
  seats: [
    { gx: 18, gy: 15 },
    { gx: 20, gy: 15 },
    { gx: 22, gy: 15 },
    { gx: 23, gy: 17 },
    { gx: 22, gy: 18 },
    { gx: 20, gy: 18 },
    { gx: 18, gy: 18 },
    { gx: 17, gy: 17 },
    { gx: 19, gy: 16 },
    { gx: 21, gy: 16 },
  ] as GridPoint[],
};

export const DEPARTMENTS: DepartmentConfig[] = [
  {
    id: 'exec',
    name: 'Executive Suite',
    shortName: 'Executive',
    accentHex: '#C9A461',
    floorHex: '#18171C',
    zoneBounds: { minX: 16, minY: 1, maxX: 25, maxY: 9 },
    huddleTile: { gx: 20, gy: 7 },
    managerId: 'emp-ceo-01',
    description: 'AI Chief Executive Officer, Chief of Staff, Corporate Strategy & Governance.',
  },
  {
    id: 'eng',
    name: 'Engineering',
    shortName: 'Engineering',
    accentHex: '#5A84D6',
    floorHex: '#131720',
    zoneBounds: { minX: 1, minY: 1, maxX: 13, maxY: 11 },
    huddleTile: { gx: 7, gy: 10 },
    managerId: 'emp-eng-01',
    description: 'Platform architecture, distributed systems, frontend, security, and SRE.',
  },
  {
    id: 'product',
    name: 'Product & Design',
    shortName: 'Product',
    accentHex: '#8C7CC4',
    floorHex: '#161520',
    zoneBounds: { minX: 28, minY: 1, maxX: 40, maxY: 11 },
    huddleTile: { gx: 34, gy: 10 },
    managerId: 'emp-product-01',
    description: 'Product strategy, design systems, UX research, and roadmap synthesis.',
  },
  {
    id: 'ai',
    name: 'Data & AI Research',
    shortName: 'AI Research',
    accentHex: '#48A39A',
    floorHex: '#121A1D',
    zoneBounds: { minX: 1, minY: 13, maxX: 13, maxY: 21 },
    huddleTile: { gx: 11, gy: 17 },
    managerId: 'emp-ai-01',
    description: 'Multi-agent orchestration, evaluation harnesses, memory systems, and data science.',
  },
  {
    id: 'growth',
    name: 'Growth & Marketing',
    shortName: 'Growth',
    accentHex: '#C28A55',
    floorHex: '#1B1816',
    zoneBounds: { minX: 28, minY: 13, maxX: 40, maxY: 21 },
    huddleTile: { gx: 30, gy: 17 },
    managerId: 'emp-growth-01',
    description: 'Brand positioning, enterprise demand generation, content, and developer relations.',
  },
  {
    id: 'sales',
    name: 'Sales & Revenue',
    shortName: 'Sales',
    accentHex: '#4E9E7E',
    floorHex: '#121B19',
    zoneBounds: { minX: 1, minY: 23, maxX: 13, maxY: 32 },
    huddleTile: { gx: 7, gy: 24 },
    managerId: 'emp-sales-01',
    description: 'Enterprise accounts, solutions engineering, revenue ops, and strategic partnerships.',
  },
  {
    id: 'finance',
    name: 'Finance & Legal',
    shortName: 'Finance',
    accentHex: '#7382C7',
    floorHex: '#151721',
    zoneBounds: { minX: 16, minY: 23, maxX: 25, maxY: 32 },
    huddleTile: { gx: 20, gy: 24 },
    managerId: 'emp-finance-01',
    description: 'Financial planning, FinOps cost controls, commercial legal, and risk compliance.',
  },
  {
    id: 'ops',
    name: 'Operations & Support',
    shortName: 'Operations',
    accentHex: '#B07082',
    floorHex: '#1B151A',
    zoneBounds: { minX: 28, minY: 23, maxX: 40, maxY: 32 },
    huddleTile: { gx: 34, gy: 24 },
    managerId: 'emp-ops-01',
    description: 'Enterprise support, incident response, workplace IT, and vendor operations.',
  },
];

const SKIN_PALETTE = [0xf4cfb0, 0xe8b98e, 0xd49b6a, 0xf8dcc4, 0xc68652, 0x9b6234];
const FEMALE_HAIR_PALETTE = [0x1c191e, 0x3b2314, 0x5c341d, 0x8f6234, 0xb98c4d, 0x4b1d1d, 0x261c18];
const MALE_HAIR_PALETTE = [0x151821, 0x2b1d14, 0x4a3121, 0x10131a, 0x5d402c, 0x3a3f4a];

const FEMALE_WARDROBE_COLORS: Record<DepartmentId, number[]> = {
  exec: [0xf2ece4, 0x1f2636, 0x6b2238, 0xc9a461],
  eng: [0x26416b, 0x1e5652, 0xe9e3da, 0x3d3556],
  product: [0x6e4a82, 0x8c4a64, 0xf0e8df, 0x2b4b63],
  ai: [0x1f5e59, 0x304b75, 0xede6dc, 0x5a3d6b],
  growth: [0x8c4755, 0xc79258, 0xf3ece4, 0x2f594c],
  sales: [0x1f5947, 0x6b283c, 0xf0e9e0, 0x273f69],
  finance: [0x2e3b6e, 0xf2ece4, 0x5e2b3e, 0x284e52],
  ops: [0x783f54, 0x2e4566, 0xefe7dd, 0x34594c],
};

const MALE_WARDROBE_COLORS: Record<DepartmentId, number[]> = {
  exec: [0x1e2430, 0x2a2422, 0x1b2b42],
  eng: [0x243856, 0x2a313d, 0x1f4042],
  product: [0x383254, 0x2b3342, 0x423339],
  ai: [0x1d4042, 0x253042, 0x2f3b4c],
  growth: [0x47332a, 0x28364a, 0x3c2c38],
  sales: [0x1f4037, 0x23344f, 0x2b2f3a],
  finance: [0x222c4d, 0x272a33, 0x302938],
  ops: [0x3a2934, 0x263140, 0x2c3b38],
};

function makeAppearance(
  dept: DepartmentId,
  idx: number,
  style: 'feminine' | 'masculine'
): EmployeeAppearance {
  const palette = style === 'feminine' ? FEMALE_WARDROBE_COLORS[dept] : MALE_WARDROBE_COLORS[dept];
  const hairPool = style === 'feminine' ? FEMALE_HAIR_PALETTE : MALE_HAIR_PALETTE;
  return {
    skinColor: SKIN_PALETTE[(idx + (dept.length % 3)) % SKIN_PALETTE.length],
    hairColor: hairPool[(idx * 3 + dept.charCodeAt(0)) % hairPool.length],
    shirtColor: palette[idx % palette.length],
    accentColor: style === 'feminine' ? 0xf5d696 : 0xe2e8f0,
    style,
  };
}

interface RosterSpec {
  id: string;
  name: string;
  role: string;
  tier: 'ceo' | 'manager' | 'specialist';
  style: 'feminine' | 'masculine';
  tools: string[];
  modelId?: string;
}

const DEPARTMENT_ROSTERS: Record<DepartmentId, RosterSpec[]> = {
  exec: [
    { id: 'emp-ceo-01', name: 'Aria Vance', role: 'Chief Executive Officer', tier: 'ceo', style: 'feminine', tools: ['strategic_delegation', 'executive_synthesis', 'approval_gate', 'org_routing'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-exec-02', name: 'Julian Mercer', role: 'Chief of Staff', tier: 'specialist', style: 'masculine', tools: ['board_briefing', 'cross_dept_alignment', 'kpi_tracking'] },
    { id: 'emp-exec-03', name: 'Nadia Al-Khouri', role: 'VP of Corporate Strategy', tier: 'specialist', style: 'feminine', tools: ['market_analysis', 'scenario_modeling', 'okrs'] },
    { id: 'emp-exec-04', name: 'Sophia Lindstrom', role: 'Executive Operations Lead', tier: 'specialist', style: 'feminine', tools: ['cadence_planning', 'risk_escalation', 'audit_log'] },
    { id: 'emp-exec-05', name: 'Priya Nair', role: 'Corporate Governance Counsel', tier: 'specialist', style: 'feminine', tools: ['policy_review', 'ethics_signoff', 'compliance_gate'] },
  ],
  eng: [
    { id: 'emp-eng-01', name: 'Marcus Chen', role: 'VP of Engineering', tier: 'manager', style: 'masculine', tools: ['architecture_review', 'sprint_delegation', 'release_signoff'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-eng-02', name: 'Liam O’Connor', role: 'Principal Distributed Systems Eng', tier: 'specialist', style: 'masculine', tools: ['system_design', 'scaling_audit', 'websocket_mesh'] },
    { id: 'emp-eng-03', name: 'Aiko Watanabe', role: 'Staff Frontend Architect', tier: 'specialist', style: 'feminine', tools: ['react_architecture', 'ui_perf', 'design_tokens'] },
    { id: 'emp-eng-04', name: 'Mateo Silva', role: 'Senior Graphics & WebGL Engineer', tier: 'specialist', style: 'masculine', tools: ['isometric_rendering', 'sprite_pipelines', 'webgl_opt'] },
    { id: 'emp-eng-05', name: 'Zara Haddad', role: 'Principal Security Architect', tier: 'specialist', style: 'feminine', tools: ['threat_modeling', 'zero_trust_rules', 'secret_scanning'] },
    { id: 'emp-eng-06', name: 'Clara Kensington', role: 'Staff Database Engineer', tier: 'specialist', style: 'feminine', tools: ['schema_design', 'query_tuning', 'migrations'] },
    { id: 'emp-eng-07', name: 'Mei-Ling Zhou', role: 'Platform SRE Lead', tier: 'specialist', style: 'feminine', tools: ['slo_monitoring', 'incident_playbooks', 'autoscaling'] },
    { id: 'emp-eng-08', name: 'Daniel Kim', role: 'Backend API Engineer', tier: 'specialist', style: 'masculine', tools: ['rest_api', 'rate_limiting', 'auth_middleware'] },
    { id: 'emp-eng-09', name: 'Chloe Dubois', role: 'QA & Release Automation Lead', tier: 'specialist', style: 'feminine', tools: ['e2e_testing', 'regression_matrix', 'ci_gates'] },
    { id: 'emp-eng-10', name: 'Anika Sharma', role: 'DevOps & Infrastructure Eng', tier: 'specialist', style: 'feminine', tools: ['container_build', 'cloud_run', 'iac_review'] },
    { id: 'emp-eng-11', name: 'Hannah Lindholm', role: 'Realtime Messaging Engineer', tier: 'specialist', style: 'feminine', tools: ['pubsub_routing', 'ws_reconciliation', 'presence'] },
    { id: 'emp-eng-12', name: 'Carlos Mendoza', role: 'SDK & Integrations Engineer', tier: 'specialist', style: 'masculine', tools: ['provider_adapters', 'webhook_signing', 'openapi'] },
    { id: 'emp-eng-13', name: 'Tessa Van Der Berg', role: 'Accessibility Engineer', tier: 'specialist', style: 'feminine', tools: ['wcag_audit', 'keyboard_nav', 'aria_testing'] },
    { id: 'emp-eng-14', name: 'Yuna Sato', role: 'Performance Telemetry Eng', tier: 'specialist', style: 'feminine', tools: ['profiling', 'latency_budgets', 'memory_audit'] },
    { id: 'emp-eng-15', name: 'Amara Okafor', role: 'Cloud Security Engineer', tier: 'specialist', style: 'feminine', tools: ['iam_policy', 'encryption_review', 'audit_trails'] },
    { id: 'emp-eng-16', name: 'Lucas Rossi', role: 'Full-Stack Product Engineer', tier: 'specialist', style: 'masculine', tools: ['feature_delivery', 'state_sync', 'api_contracts'] },
    { id: 'emp-eng-17', name: 'Freya Nystrom', role: 'Build & Tooling Engineer', tier: 'specialist', style: 'feminine', tools: ['vite_bundling', 'ts_strictness', 'monorepo_ci'] },
    { id: 'emp-eng-18', name: 'Nadia Benali', role: 'Edge & Caching Engineer', tier: 'specialist', style: 'feminine', tools: ['cache_strategy', 'redis_patterns', 'cdn_rules'] },
  ],
  product: [
    { id: 'emp-product-01', name: 'Elena Rostova', role: 'VP of Product', tier: 'manager', style: 'feminine', tools: ['roadmap_prioritization', 'prd_review', 'launch_alignment'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-product-02', name: 'Noah Sterling', role: 'Principal UX Designer', tier: 'specialist', style: 'masculine', tools: ['interaction_flows', 'wireframes', 'usability_audit'] },
    { id: 'emp-product-03', name: 'Yuki Nakamura', role: 'Design Systems Lead', tier: 'specialist', style: 'feminine', tools: ['typography_scale', 'component_specs', 'token_governance'] },
    { id: 'emp-product-04', name: 'Sofia Alvarez', role: 'Senior Product Manager — Core', tier: 'specialist', style: 'feminine', tools: ['prd_drafting', 'milestone_scoping', 'customer_discovery'] },
    { id: 'emp-product-05', name: 'Ethan Wright', role: 'Senior Product Manager — AI', tier: 'specialist', style: 'masculine', tools: ['agent_workflows', 'approval_ux', 'prompt_specs'] },
    { id: 'emp-product-06', name: 'Leila Mansouri', role: 'Lead UX Researcher', tier: 'specialist', style: 'feminine', tools: ['interview_synthesis', 'persona_mapping', 'friction_logs'] },
    { id: 'emp-product-07', name: 'Isabelle Weber', role: 'Spatial Interface Designer', tier: 'specialist', style: 'feminine', tools: ['isometric_layout', 'visual_hierarchy', 'camera_ux'] },
    { id: 'emp-product-08', name: 'Maya Deshmukh', role: 'Product Analytics Lead', tier: 'specialist', style: 'feminine', tools: ['funnel_metrics', 'retention_cohorts', 'experiment_design'] },
    { id: 'emp-product-09', name: 'Oliver Grant', role: 'Technical Product Manager', tier: 'specialist', style: 'masculine', tools: ['api_packaging', 'enterprise_sso', 'sla_tiers'] },
    { id: 'emp-product-10', name: 'Camille Laurent', role: 'Motion & Interaction Designer', tier: 'specialist', style: 'feminine', tools: ['micro_interactions', 'state_transitions', 'visual_polish'] },
    { id: 'emp-product-11', name: 'Minji Cho', role: 'Documentation & DX Lead', tier: 'specialist', style: 'feminine', tools: ['api_docs', 'onboarding_guides', 'changelog'] },
    { id: 'emp-product-12', name: 'Amina Diallo', role: 'Enterprise Workflow PM', tier: 'specialist', style: 'feminine', tools: ['rbac_workflows', 'audit_reporting', 'admin_console'] },
    { id: 'emp-product-13', name: 'Katerina Novak', role: 'Competitive Intelligence Lead', tier: 'specialist', style: 'feminine', tools: ['feature_benchmarks', 'win_loss_notes', 'positioning'] },
    { id: 'emp-product-14', name: 'Grace Thornton', role: 'Content Designer', tier: 'specialist', style: 'feminine', tools: ['ux_copywriting', 'empty_states', 'terminology'] },
  ],
  ai: [
    { id: 'emp-ai-01', name: 'Dr. Aris Thorne', role: 'Head of AI Research', tier: 'manager', style: 'masculine', tools: ['graph_orchestration', 'model_routing', 'safety_evals'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-ai-02', name: 'Dr. Linnea Berg', role: 'Multi-Agent Systems Scientist', tier: 'specialist', style: 'feminine', tools: ['stategraph_design', 'delegation_protocols', 'loop_guards'] },
    { id: 'emp-ai-03', name: 'Tariq Hassan', role: 'Memory Architecture Lead', tier: 'specialist', style: 'masculine', tools: ['episodic_memory', 'context_compression', 'retrieval_ranking'] },
    { id: 'emp-ai-04', name: 'Clara Moreau', role: 'LLM Evaluation Engineer', tier: 'specialist', style: 'feminine', tools: ['rubric_benchmarks', 'hallucination_audit', 'regression_evals'] },
    { id: 'emp-ai-05', name: 'Meera Menon', role: 'Prompt & Schema Engineer', tier: 'specialist', style: 'feminine', tools: ['structured_outputs', 'tool_schemas', 'system_prompts'] },
    { id: 'emp-ai-06', name: 'Sienna Park', role: 'Model Cost & Routing Analyst', tier: 'specialist', style: 'feminine', tools: ['token_budgeting', 'provider_routing', 'latency_tradeoffs'] },
    { id: 'emp-ai-07', name: 'Mikhail Volkov', role: 'AI Safety & Guardrails Lead', tier: 'specialist', style: 'masculine', tools: ['hitl_thresholds', 'policy_filters', 'red_teaming'] },
    { id: 'emp-ai-08', name: 'Beatriz Costa', role: 'Data Pipeline Architect', tier: 'specialist', style: 'feminine', tools: ['event_ingestion', 'telemetry_etl', 'warehouse_models'] },
    { id: 'emp-ai-09', name: 'Chloe Chen', role: 'Tool-Use Runtime Engineer', tier: 'specialist', style: 'feminine', tools: ['function_calling', 'sandbox_execution', 'retry_policies'] },
    { id: 'emp-ai-10', name: 'Fatima Zahra', role: 'Applied ML Engineer', tier: 'specialist', style: 'feminine', tools: ['intent_routing', 'embedding_search', 'clustering'] },
    { id: 'emp-ai-11', name: 'Gideon Brooks', role: 'Observability & Tracing Eng', tier: 'specialist', style: 'masculine', tools: ['trace_spans', 'token_attribution', 'error_analytics'] },
    { id: 'emp-ai-12', name: 'Hana Kovalenko', role: 'Knowledge Graph Engineer', tier: 'specialist', style: 'feminine', tools: ['entity_linking', 'org_ontology', 'fact_verification'] },
    { id: 'emp-ai-13', name: 'Valentina Morales', role: 'Synthetic Testing Specialist', tier: 'specialist', style: 'feminine', tools: ['edge_case_suites', 'stress_prompts', 'determinism'] },
    { id: 'emp-ai-14', name: 'Nora Lind', role: 'AI Governance Researcher', tier: 'specialist', style: 'feminine', tools: ['model_cards', 'auditability', 'risk_scoring'] },
  ],
  growth: [
    { id: 'emp-growth-01', name: 'Sora Takahashi', role: 'VP of Growth & Marketing', tier: 'manager', style: 'feminine', tools: ['gtm_strategy', 'campaign_delegation', 'launch_comms'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-growth-02', name: 'Avery Jenkins', role: 'Product Marketing Director', tier: 'specialist', style: 'feminine', tools: ['messaging_matrix', 'launch_narrative', 'battlecards'] },
    { id: 'emp-growth-03', name: 'Isabella Conti', role: 'Brand & Creative Lead', tier: 'specialist', style: 'feminine', tools: ['brand_voice', 'campaign_concepts', 'visual_briefs'] },
    { id: 'emp-growth-04', name: 'Kofi Mensah', role: 'Demand Generation Lead', tier: 'specialist', style: 'masculine', tools: ['abm_campaigns', 'pipeline_attribution', 'webinar_plans'] },
    { id: 'emp-growth-05', name: 'Rachel Goldstein', role: 'Content Strategy Architect', tier: 'specialist', style: 'feminine', tools: ['editorial_calendar', 'case_studies', 'whitepapers'] },
    { id: 'emp-growth-06', name: 'Elena Herrera', role: 'Developer Relations Lead', tier: 'specialist', style: 'feminine', tools: ['tech_blogs', 'sdk_demos', 'community_programs'] },
    { id: 'emp-growth-07', name: 'Phoebe Sinclair', role: 'Lifecycle & CRM Manager', tier: 'specialist', style: 'feminine', tools: ['onboarding_emails', 'activation_triggers', 'churn_winback'] },
    { id: 'emp-growth-08', name: 'Soo-Jin Seo', role: 'SEO & Organic Growth Analyst', tier: 'specialist', style: 'feminine', tools: ['keyword_clusters', 'technical_seo', 'content_audits'] },
    { id: 'emp-growth-09', name: 'Diana Kowalczyk', role: 'PR & Analyst Relations Lead', tier: 'specialist', style: 'feminine', tools: ['press_releases', 'analyst_briefings', 'media_kits'] },
    { id: 'emp-growth-10', name: 'Theo Moreau', role: 'Growth Experimentation Lead', tier: 'specialist', style: 'masculine', tools: ['landing_tests', 'conversion_cro', 'pricing_page'] },
    { id: 'emp-growth-11', name: 'Ananya Rao', role: 'Partner Marketing Manager', tier: 'specialist', style: 'feminine', tools: ['co_marketing', 'ecosystem_events', 'joint_webinars'] },
    { id: 'emp-growth-12', name: 'Callum Fraser', role: 'Events & Executive Briefings', tier: 'specialist', style: 'masculine', tools: ['summit_runbook', 'demo_booths', 'vip_dinners'] },
    { id: 'emp-growth-13', name: 'Lina Al-Sabah', role: 'Social & Community Strategist', tier: 'specialist', style: 'feminine', tools: ['launch_threads', 'community_pulse', 'advocacy'] },
  ],
  sales: [
    { id: 'emp-sales-01', name: 'Devon Brooks', role: 'VP of Sales & Revenue', tier: 'manager', style: 'masculine', tools: ['pipeline_review', 'deal_desk', 'enterprise_strategy'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-sales-02', name: 'Gabriela Rojas', role: 'Enterprise Account Executive', tier: 'specialist', style: 'feminine', tools: ['account_plans', 'exec_proposals', 'rfp_responses'] },
    { id: 'emp-sales-03', name: 'Patrick Vance', role: 'Principal Solutions Architect', tier: 'specialist', style: 'masculine', tools: ['poc_scoping', 'security_questionnaires', 'arch_demos'] },
    { id: 'emp-sales-04', name: 'Suki Tan', role: 'Revenue Operations Director', tier: 'specialist', style: 'feminine', tools: ['forecast_modeling', 'territory_design', 'crm_hygiene'] },
    { id: 'emp-sales-05', name: 'Jordan Ellis', role: 'Customer Success Director', tier: 'specialist', style: 'feminine', tools: ['qbr_decks', 'adoption_health', 'expansion_playbooks'] },
    { id: 'emp-sales-06', name: 'Divya Sharma', role: 'Strategic Partnerships Lead', tier: 'specialist', style: 'feminine', tools: ['channel_agreements', 'gsi_enablement', 'co_sell'] },
    { id: 'emp-sales-07', name: 'Maren Lindqvist', role: 'Mid-Market Sales Lead', tier: 'specialist', style: 'feminine', tools: ['outbound_sequences', 'discovery_scripts', 'trial_conversion'] },
    { id: 'emp-sales-08', name: 'Andre Baptiste', role: 'Sales Enablement Manager', tier: 'specialist', style: 'masculine', tools: ['objection_handling', 'pitch_decks', 'rep_certification'] },
    { id: 'emp-sales-09', name: 'Julia Kowalski', role: 'Enterprise Solutions Engineer', tier: 'specialist', style: 'feminine', tools: ['custom_integrations', 'roi_calculators', 'live_sandboxes'] },
    { id: 'emp-sales-10', name: 'Nadia Osei', role: 'Commercial Account Executive', tier: 'specialist', style: 'feminine', tools: ['quote_building', 'renewal_negotiation', 'multi_year'] },
    { id: 'emp-sales-11', name: 'Valeria Cruz', role: 'Customer Onboarding Manager', tier: 'specialist', style: 'feminine', tools: ['kickoff_plans', 'milestone_checklists', 'training'] },
    { id: 'emp-sales-12', name: 'Simon Hughes', role: 'SDR Team Lead', tier: 'specialist', style: 'masculine', tools: ['prospect_research', 'qualification_bant', 'meeting_handoff'] },
    { id: 'emp-sales-13', name: 'Layla Haddad', role: 'Renewals & Retention Specialist', tier: 'specialist', style: 'feminine', tools: ['renewal_risk', 'contract_amendments', 'ndr_tracking'] },
    { id: 'emp-sales-14', name: 'Claire Reid', role: 'Deal Desk Analyst', tier: 'specialist', style: 'feminine', tools: ['discount_approvals', 'margin_checks', 'order_forms'] },
  ],
  finance: [
    { id: 'emp-finance-01', name: 'Claire Lindqvist', role: 'Chief Financial Officer', tier: 'manager', style: 'feminine', tools: ['budget_approval', 'finops_governance', 'board_reporting'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-finance-02', name: 'Arthur Pendelton', role: 'VP of FP&A', tier: 'specialist', style: 'masculine', tools: ['annual_operating_plan', 'cashflow_forecast', 'unit_economics'] },
    { id: 'emp-finance-03', name: 'Miriam Levy', role: 'General Counsel', tier: 'specialist', style: 'feminine', tools: ['msa_redlines', 'ip_licensing', 'regulatory_review'] },
    { id: 'emp-finance-04', name: 'Kavita Gupta', role: 'AI FinOps & API Cost Lead', tier: 'specialist', style: 'feminine', tools: ['token_cost_audit', 'budget_alerts', 'provider_pricing'] },
    { id: 'emp-finance-05', name: 'Helena Novak', role: 'Privacy & Compliance Officer', tier: 'specialist', style: 'feminine', tools: ['soc2_controls', 'gdpr_dpas', 'data_retention'] },
    { id: 'emp-finance-06', name: 'Gregory Shaw', role: 'Corporate Controller', tier: 'specialist', style: 'masculine', tools: ['revenue_recognition', 'close_checklist', 'audit_prep'] },
    { id: 'emp-finance-07', name: 'Yasmine Farouk', role: 'Commercial Contracts Counsel', tier: 'specialist', style: 'feminine', tools: ['enterprise_sla', 'vendor_contracts', 'oss_license_check'] },
    { id: 'emp-finance-08', name: 'Hannah Bauer', role: 'Treasury & Risk Analyst', tier: 'specialist', style: 'feminine', tools: ['fx_exposure', 'insurance_coverage', 'vendor_risk'] },
    { id: 'emp-finance-09', name: 'Keiko Fujimoto', role: 'Procurement & Vendor Lead', tier: 'specialist', style: 'feminine', tools: ['saas_consolidation', 'cloud_commits', 'rfp_scoring'] },
    { id: 'emp-finance-10', name: 'Tomasz Zielinski', role: 'Tax & International Strategy', tier: 'specialist', style: 'masculine', tools: ['entity_compliance', 'vat_nexus', 'rd_credits'] },
    { id: 'emp-finance-11', name: 'Rebecca Cole', role: 'Billing & Revenue Systems Lead', tier: 'specialist', style: 'feminine', tools: ['usage_metering', 'invoicing_qa', 'stripe_reconcile'] },
    { id: 'emp-finance-12', name: 'Olivia Foster', role: 'Investor Relations Lead', tier: 'specialist', style: 'feminine', tools: ['quarterly_letters', 'metrics_pack', 'cap_table'] },
    { id: 'emp-finance-13', name: 'Aisha Mohammed', role: 'Internal Audit Manager', tier: 'specialist', style: 'feminine', tools: ['control_testing', 'approval_audits', 'policy_exceptions'] },
  ],
  ops: [
    { id: 'emp-ops-01', name: 'Omar Al-Mansoor', role: 'VP of Operations & Support', tier: 'manager', style: 'masculine', tools: ['incident_command', 'sla_oversight', 'ops_delegation'], modelId: 'gemini-4-hydrogen' },
    { id: 'emp-ops-02', name: 'Natalie Brooks', role: 'Technical Support Director', tier: 'specialist', style: 'feminine', tools: ['escalation_triage', 'kb_authoring', 'csat_review'] },
    { id: 'emp-ops-03', name: 'Daisuke Mori', role: 'Workplace IT & Identity Lead', tier: 'specialist', style: 'masculine', tools: ['sso_provisioning', 'device_mdm', 'access_reviews'] },
    { id: 'emp-ops-04', name: 'Elena Morales', role: 'People Operations Partner', tier: 'specialist', style: 'feminine', tools: ['onboarding_flows', 'org_design', 'policy_handbook'] },
    { id: 'emp-ops-05', name: 'Tunde Adeyemi', role: 'Incident Response Commander', tier: 'specialist', style: 'feminine', tools: ['sev1_bridge', 'postmortems', 'status_comms'] },
    { id: 'emp-ops-06', name: 'Klara Johansson', role: 'Business Systems Manager', tier: 'specialist', style: 'feminine', tools: ['workflow_automation', 'crm_erp_sync', 'data_hygiene'] },
    { id: 'emp-ops-07', name: 'Victor Tan', role: 'Tier-3 Support Escalation Eng', tier: 'specialist', style: 'masculine', tools: ['log_analysis', 'repro_harnesses', 'bug_handoff'] },
    { id: 'emp-ops-08', name: 'Fiona MacLeod', role: 'Trust & Safety Operations', tier: 'specialist', style: 'feminine', tools: ['abuse_triage', 'policy_enforcement', 'appeals'] },
    { id: 'emp-ops-09', name: 'Rafael Oliveira', role: 'Supply & Vendor Ops Analyst', tier: 'specialist', style: 'masculine', tools: ['sla_scorecards', 'qbr_tracking', 'continuity_plans'] },
    { id: 'emp-ops-10', name: 'Zoe Papadopoulos', role: 'Knowledge Base Architect', tier: 'specialist', style: 'feminine', tools: ['runbook_templates', 'help_center', 'macro_audits'] },
    { id: 'emp-ops-11', name: 'Lucia Ruiz', role: 'Global Shift & Capacity Lead', tier: 'specialist', style: 'feminine', tools: ['coverage_rosters', 'queue_forecasting', 'handoff_notes'] },
    { id: 'emp-ops-12', name: 'Ingrid Solheim', role: 'Quality Assurance — Support', tier: 'specialist', style: 'feminine', tools: ['ticket_rubrics', 'coaching_notes', 'response_slas'] },
    { id: 'emp-ops-13', name: 'Malcolm Whitaker', role: 'Business Continuity Planner', tier: 'specialist', style: 'masculine', tools: ['dr_drills', 'backup_audits', 'failover_checklists'] },
  ],
};

function computeDeskTiles(dept: DepartmentConfig, count: number): GridPoint[] {
  const { minX, minY, maxX, maxY } = dept.zoneBounds;
  const tiles: GridPoint[] = [];

  if (dept.id === 'exec') {
    // Executive Suite: CEO centerpiece desk + 4 flanking senior executive desks
    tiles.push({ gx: 20, gy: 3 }); // CEO Aria Vance
    tiles.push({ gx: 17, gy: 5 });
    tiles.push({ gx: 23, gy: 5 });
    tiles.push({ gx: 18, gy: 8 });
    tiles.push({ gx: 22, gy: 8 });
    return tiles;
  }

  // Place Department Manager at a prominent front desk, specialists in clean 2-step studio pods
  const cols = Math.floor((maxX - minX) / 2);
  let idx = 0;
  for (let y = minY + 1; y <= maxY - 1 && idx < count; y += 2) {
    for (let c = 0; c <= cols && idx < count; c++) {
      const gx = minX + 1 + c * 2;
      if (gx <= maxX - 1) {
        // Avoid overlapping huddle tile directly
        if (gx === dept.huddleTile.gx && y === dept.huddleTile.gy) continue;
        tiles.push({ gx, gy: y });
        idx++;
      }
    }
  }

  // Fallback fill if tight grid needed
  for (let y = minY + 1; y <= maxY - 1 && tiles.length < count; y++) {
    for (let gx = minX + 1; gx <= maxX - 1 && tiles.length < count; gx++) {
      if (
        !tiles.some((t) => t.gx === gx && t.gy === y) &&
        !(gx === dept.huddleTile.gx && y === dept.huddleTile.gy)
      ) {
        tiles.push({ gx, gy: y });
      }
    }
  }

  return tiles;
}

export function buildInitialEmployees(): EmployeeRecord[] {
  const employees: EmployeeRecord[] = [];
  for (const dept of DEPARTMENTS) {
    const roster = DEPARTMENT_ROSTERS[dept.id];
    const deskTiles = computeDeskTiles(dept, roster.length);

    roster.forEach((spec, idx) => {
      const desk = deskTiles[idx] ?? { gx: dept.zoneBounds.minX + 1, gy: dept.zoneBounds.minY + 1 };
      employees.push({
        id: spec.id,
        name: spec.name,
        role: spec.role,
        departmentId: dept.id,
        tier: spec.tier,
        modelProvider: 'gemini',
        modelId: spec.modelId ?? (spec.tier === 'specialist' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen'),
        tools: spec.tools,
        deskTile: desk,
        currentTile: { ...desk },
        targetTile: null,
        status: 'idle',
        statusNote: 'Seated at workstation · Ready for assignment',
        currentTaskId: null,
        appearance: makeAppearance(dept.id, idx, spec.style),
        memory: [],
        taskHistory: [],
      });
    });
  }
  return employees;
}
