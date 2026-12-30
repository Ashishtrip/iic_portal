// Deterministic synthetic fixture generator for large (~800-node) multi-module software apps
// and oversize/test payloads without bloating the repository with huge static JSON files.

export function generateLargeSyntheticGraphJson(nodeCount = 800): Record<string, unknown> {
  const modules = ['auth', 'billing', 'catalog', 'orders', 'analytics', 'notifications', 'search', 'inventory'];
  const layers = ['routes', 'services', 'models', 'components', 'utils'];
  const nodes: Array<Record<string, unknown>> = [];
  const edges: Array<Record<string, unknown>> = [];

  for (let i = 0; i < nodeCount; i++) {
    const mod = modules[i % modules.length];
    const layer = layers[Math.floor(i / modules.length) % layers.length];
    const ext = layer === 'components' ? 'tsx' : 'ts';
    nodes.push({
      id: `lg_${i}`,
      kind: layer === 'routes' ? 'ENDPOINT' : layer === 'models' ? 'TABLE' : 'FILE',
      path: `src/${mod}/${layer}/item_${i}.${ext}`,
      name: `${mod}_${layer}_${i}`,
      summary: `Synthetic ${layer} node inside ${mod} module (#${i}).`,
      language: 'TypeScript',
    });
  }

  for (let i = 0; i < nodeCount; i++) {
    // Intra-module dependency
    const nextInMod = i + modules.length;
    if (nextInMod < nodeCount) {
      edges.push({ from: `lg_${i}`, to: `lg_${nextInMod}`, kind: 'IMPORTS', weight: 1 });
    }
    // Cross-module dependency every 13th node
    if (i % 13 === 0 && i + 1 < nodeCount) {
      edges.push({ from: `lg_${i}`, to: `lg_${i + 1}`, kind: 'CALLS', weight: 2 });
    }
    // Intentional cycle inside auth module
    if (i === 0) {
      edges.push({ from: `lg_${modules.length * 2}`, to: 'lg_0', kind: 'CALLS', weight: 1 });
    }
  }

  return {
    toolVersion: 'synthetic-large-1.0',
    schemaVariant: 'standard-v1',
    synthetic: true,
    nodes,
    edges,
  };
}

export function generateSecondVersionWebAppJson(): Record<string, unknown> {
  return {
    toolVersion: 'synthetic-fixture-1.1',
    schemaVariant: 'standard-v1',
    synthetic: true,
    nodes: [
      { id: 'n_ui_dash', kind: 'FILE', path: 'src/pages/Dashboard.tsx', name: 'Dashboard', summary: 'Updated merchant analytics dashboard with GST card.' },
      { id: 'n_ui_inv', kind: 'FILE', path: 'src/pages/Invoices.tsx', name: 'Invoices', summary: 'Invoice list and GST summary screen.' },
      { id: 'n_ui_gst', kind: 'FILE', path: 'src/pages/GstReport.tsx', name: 'GstReport', summary: 'New quarterly GST report download screen.' },
      { id: 'n_api_sales', kind: 'ENDPOINT', path: 'src/routes/sales.ts', name: 'SalesRoutes', summary: 'REST handlers for sales ingestion and reporting.' },
      { id: 'n_api_inv', kind: 'ENDPOINT', path: 'src/routes/invoices.ts', name: 'InvoiceRoutes', summary: 'REST handlers for invoice generation.' },
      { id: 'n_svc_sales', kind: 'MODULE', path: 'src/services/salesService.ts', name: 'SalesService', summary: 'Aggregates daily sales and computes cashflow trends.' },
      { id: 'n_svc_tax', kind: 'MODULE', path: 'src/services/taxService.ts', name: 'TaxService', summary: 'Computes GST slabs and filing summaries (cycle resolved).' },
      { id: 'n_data_db', kind: 'TABLE', path: 'src/db/models.ts', name: 'Models', summary: 'Database schema for invoices, line items, and stores.' },
      { id: 'n_util_fmt', kind: 'FILE', path: 'src/utils/currency.ts', name: 'CurrencyUtils', summary: 'Formats INR currency strings.' },
      { id: 'n_mystery', kind: 'CUSTOM_WIDGET', path: 'src/components/SparkCard.tsx', name: 'SparkCard', summary: 'Custom KPI card component.' },
    ],
    edges: [
      { from: 'n_ui_dash', to: 'n_api_sales', kind: 'CALLS' },
      { from: 'n_ui_inv', to: 'n_api_inv', kind: 'CALLS' },
      { from: 'n_ui_gst', to: 'n_api_inv', kind: 'CALLS' },
      { from: 'n_api_sales', to: 'n_svc_sales', kind: 'IMPORTS' },
      { from: 'n_api_inv', to: 'n_svc_tax', kind: 'IMPORTS' },
      { from: 'n_svc_sales', to: 'n_svc_tax', kind: 'CALLS' },
      { from: 'n_svc_sales', to: 'n_data_db', kind: 'QUERIES' },
      { from: 'n_svc_tax', to: 'n_data_db', kind: 'QUERIES' },
      { from: 'n_svc_sales', to: 'n_util_fmt', kind: 'IMPORTS' },
    ],
  };
}
