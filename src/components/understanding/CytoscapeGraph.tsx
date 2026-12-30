import React, { useEffect, useRef, useState } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import { Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';

export interface CytoscapeNodeData {
  id: string;
  kind: string;
  name: string;
  path?: string;
  layerId?: string;
  clusterId?: string;
  metrics?: {
    fanIn: number;
    fanOut: number;
    pageRank: number;
    inCycle?: boolean;
    isOrphan?: boolean;
  };
  x?: number;
  y?: number;
}

export interface CytoscapeEdgeData {
  id: string;
  from: string;
  to: string;
  kind: string;
  weight: number;
  isCycleEdge?: boolean;
  isLayerViolation?: boolean;
}

export interface CytoscapeLayerData {
  id: string;
  name: string;
  nodeCount: number;
  order: number;
}

interface CytoscapeGraphProps {
  nodes: CytoscapeNodeData[];
  edges: CytoscapeEdgeData[];
  layers?: CytoscapeLayerData[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  highlightedNodeIds?: string[];
  darkMode?: boolean;
}

const KIND_COLOR: Record<string, string> = {
  FILE: '#5B3DF5',
  MODULE: '#5B3DF5',
  CLASS: '#2FCB9A',
  FUNCTION: '#FF6B4A',
  SERVICE: '#3B82F6',
  ROUTE: '#F59E0B',
  COMPONENT: '#8B5CF6',
  DATA_MODEL: '#10B981',
};

function sanitizeLabel(text: string): string {
  const plain = String(text ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  return plain.length > 26 ? `${plain.slice(0, 25)}…` : plain;
}

export const CytoscapeGraph: React.FC<CytoscapeGraphProps> = ({
  nodes,
  edges,
  layers = [],
  selectedNodeId,
  onSelectNode,
  highlightedNodeIds = [],
  darkMode = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const [layoutMode, setLayoutMode] = useState<'cose' | 'breadthfirst' | 'circle'>('cose');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;

    const layerIds = new Set<string>();
    const elements: cytoscape.ElementDefinition[] = [];

    for (const layer of layers) {
      if (nodes.some((n) => n.layerId === layer.id)) {
        layerIds.add(layer.id);
        elements.push({
          data: {
            id: `layer:${layer.id}`,
            label: sanitizeLabel(layer.name),
            isLayer: true,
          },
        });
      }
    }

    const nodeIdSet = new Set(nodes.map((n) => n.id));

    for (const n of nodes) {
      const parent = n.layerId && layerIds.has(n.layerId) ? `layer:${n.layerId}` : undefined;
      const color = KIND_COLOR[n.kind?.toUpperCase()] ?? '#5B3DF5';
      const size = Math.min(54, Math.max(28, 28 + (n.metrics?.fanIn ?? 0) * 2.5));
      elements.push({
        data: {
          id: n.id,
          parent,
          label: sanitizeLabel(n.name),
          kind: n.kind,
          color,
          size,
          inCycle: Boolean(n.metrics?.inCycle),
        },
      });
    }

    for (const e of edges) {
      if (!nodeIdSet.has(e.from) || !nodeIdSet.has(e.to)) continue;
      elements.push({
        data: {
          id: e.id,
          source: e.from,
          target: e.to,
          kind: e.kind,
          isAlert: Boolean(e.isCycleEdge || e.isLayerViolation),
          isLayerViolation: Boolean(e.isLayerViolation),
        },
      });
    }

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      minZoom: 0.25,
      maxZoom: 3.5,
      wheelSensitivity: 0.25,
      style: [
        {
          selector: 'node[?isLayer]',
          style: {
            shape: 'round-rectangle',
            'background-color': darkMode ? '#1E1D2E' : '#F3F1FA',
            'background-opacity': 0.55,
            'border-width': 1,
            'border-style': 'dashed',
            'border-color': darkMode ? '#48456A' : '#CFCBE3',
            label: 'data(label)',
            'font-size': 10,
            'font-weight': 600,
            color: darkMode ? '#C2BFDB' : '#58567A',
            'text-valign': 'top',
            'text-halign': 'center',
            'text-margin-y': -4,
            padding: '18px',
          },
        },
        {
          selector: 'node[!isLayer]',
          style: {
            width: 'data(size)',
            height: 'data(size)',
            'background-color': 'data(color)',
            label: 'data(label)',
            'font-size': 11,
            color: darkMode ? '#F4F3FA' : '#181826',
            'text-valign': 'bottom',
            'text-margin-y': 5,
            'border-width': 2,
            'border-color': '#FFFFFF',
            'text-outline-width': 2,
            'text-outline-color': darkMode ? '#141320' : '#FAF6EE',
          },
        },
        {
          selector: 'node[?inCycle]',
          style: {
            'border-color': '#E5484D',
            'border-width': 3,
          },
        },
        {
          selector: 'node.selected',
          style: {
            'border-color': '#5B3DF5',
            'border-width': 4,
            'overlay-color': '#5B3DF5',
            'overlay-opacity': 0.16,
          },
        },
        {
          selector: 'node.highlighted',
          style: {
            'border-color': '#D4F55C',
            'border-width': 3.5,
          },
        },
        {
          selector: 'node.faded, edge.faded',
          style: {
            opacity: 0.2,
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.5,
            'line-color': darkMode ? '#6C698F' : '#9B99BD',
            'target-arrow-color': darkMode ? '#6C698F' : '#9B99BD',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
            opacity: 0.78,
          },
        },
        {
          selector: 'edge[?isAlert]',
          style: {
            width: 2.2,
            'line-color': '#E5484D',
            'target-arrow-color': '#E5484D',
          },
        },
        {
          selector: 'edge[?isLayerViolation]',
          style: {
            'line-style': 'dashed',
          },
        },
        {
          selector: 'edge.connected',
          style: {
            width: 2.6,
            'line-color': '#5B3DF5',
            'target-arrow-color': '#5B3DF5',
            opacity: 1,
          },
        },
      ],
      layout:
        layoutMode === 'cose'
          ? { name: 'cose', animate: false, padding: 36, nodeRepulsion: () => 5200 }
          : { name: layoutMode, animate: false, padding: 36 },
    });

    cy.on('tap', 'node[!isLayer]', (evt) => {
      onSelectNode(String(evt.target.id()));
    });

    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        onSelectNode(null);
      }
    });

    cyRef.current = cy;

    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [nodes, edges, layers, layoutMode, darkMode, onSelectNode]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    cy.elements().removeClass('selected highlighted connected faded');

    if (selectedNodeId) {
      const sel = cy.$id(selectedNodeId);
      if (sel.nonempty()) {
        const connectedEdges = sel.connectedEdges();
        const neighbors = sel.closedNeighborhood();
        cy.elements().not(neighbors).not('node[?isLayer]').addClass('faded');
        sel.addClass('selected');
        connectedEdges.addClass('connected');
      }
    }

    if (highlightedNodeIds.length > 0) {
      for (const hid of highlightedNodeIds) {
        const n = cy.$id(hid);
        if (n.nonempty()) n.addClass('highlighted');
      }
    }
  }, [selectedNodeId, highlightedNodeIds]);

  const handleZoom = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({
      level: Math.max(0.25, Math.min(3.5, cy.zoom() * factor)),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };

  const handleFit = () => {
    cyRef.current?.fit(undefined, 32);
  };

  return (
    <div className="relative flex flex-col w-full">
      <div className="px-3 py-2 border-b border-mist dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-2 bg-light-surface-container-low/60 dark:bg-dark-surface-container/60">
        <div className="flex items-center gap-1.5">
          {(['cose', 'breadthfirst', 'circle'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setLayoutMode(mode)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border transition-colors ${
                layoutMode === mode
                  ? 'bg-electric-violet text-white border-electric-violet'
                  : 'bg-white dark:bg-dark-surface text-ink-muted border-mist dark:border-dark-outline-variant hover:border-electric-violet'
              }`}
            >
              {mode === 'cose' ? 'Force' : mode === 'breadthfirst' ? 'Hierarchy' : 'Circle'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleZoom(1.25)}
            aria-label="Zoom in"
            className="p-1.5 rounded-md border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface hover:border-electric-violet"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoom(0.8)}
            aria-label="Zoom out"
            className="p-1.5 rounded-md border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface hover:border-electric-violet"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFit}
            aria-label="Fit graph to view"
            className="p-1.5 rounded-md border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface hover:border-electric-violet"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Collapse canvas' : 'Expand canvas'}
            className="p-1.5 rounded-md border border-mist dark:border-dark-outline-variant bg-white dark:bg-dark-surface hover:border-electric-violet"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`w-full ${expanded ? 'h-[680px]' : 'h-[480px]'} bg-paper/70 dark:bg-dark-background/80 transition-all`}
        aria-label="Interactive architecture dependency graph"
      />
    </div>
  );
};
