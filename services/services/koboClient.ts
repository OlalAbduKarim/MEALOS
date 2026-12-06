import { supabase } from './supabaseClient';
import {
  KoboConnection,
  KoboProjectLink,
  KoboFormLink,
  KoboSyncLog,
  KoboServerType,
  CollectionForm
} from '../types';

export interface KoboRemoteAssetSummary {
  uid: string;
  name: string;
  assetType?: string;
  ownerUsername?: string;
  hasDeployment: boolean;
  deploymentActive: boolean;
  versionId?: string;
  submissionCount: number;
  dateModified?: string;
  enketoUrl?: string;
  kobocollectServerUrl?: string;
}

export interface KoboApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  requiresOverwriteConfirmation?: boolean;
}

async function getUserAccessToken(): Promise<string> {
  if (!supabase) {
    throw new Error('Supabase authentication client is not initialized.');
  }
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    throw new Error('You must be signed in to invoke secure server-side KoboToolbox operations.');
  }
  return token;
}

async function postBackend<T>(path: string, body: Record<string, any>): Promise<KoboApiResponse<T>> {
  try {
    const jwt = await getUserAccessToken();
    const resp = await fetch(`/api/kobo${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`
      },
      body: JSON.stringify(body)
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return {
        success: false,
        error: json.error || `Server error (${resp.status})`,
        requiresOverwriteConfirmation: Boolean(json.requiresOverwriteConfirmation),
        data: json.data
      };
    }
    return {
      success: Boolean(json.success ?? true),
      data: json.data,
      error: json.error
    };
  } catch (e: any) {
    return {
      success: false,
      error: e?.message || 'Network failure communicating with Kobo integration server.'
    };
  }
}

export const koboClient = {
  connectAccount(params: {
    organisationId: string;
    serverType: KoboServerType;
    serverUrl?: string;
    apiToken: string;
  }): Promise<KoboApiResponse<KoboConnection>> {
    // apiToken is sent over HTTPS directly to server-side /api/kobo/admin/connect and never persisted client-side
    return postBackend<KoboConnection>('/admin/connect', params);
  },

  testConnection(connectionId: string): Promise<KoboApiResponse<KoboConnection>> {
    return postBackend<KoboConnection>('/admin/test', { connectionId });
  },

  disconnectConnection(connectionId: string): Promise<KoboApiResponse<KoboConnection>> {
    return postBackend<KoboConnection>('/admin/disconnect', { connectionId });
  },

  listRemoteProjects(connectionId: string): Promise<KoboApiResponse<KoboRemoteAssetSummary[]>> {
    return postBackend<KoboRemoteAssetSummary[]>('/projects/list', { connectionId });
  },

  createRemoteProject(params: {
    connectionId: string;
    projectId: string;
    name: string;
  }): Promise<KoboApiResponse<KoboProjectLink>> {
    return postBackend<KoboProjectLink>('/projects/create', params);
  },

  associateRemoteProject(params: {
    connectionId: string;
    projectId: string;
    koboAssetUid: string;
  }): Promise<KoboApiResponse<KoboProjectLink>> {
    return postBackend<KoboProjectLink>('/projects/link', params);
  },

  deployForm(params: {
    connectionId: string;
    projectId: string;
    form: CollectionForm;
    confirmOverwrite?: boolean;
  }): Promise<KoboApiResponse<KoboFormLink>> {
    return postBackend<KoboFormLink>('/forms/deploy', params);
  },

  pullSubmissions(params: {
    formLinkId: string;
    syncMode?: 'manual' | 'scheduled' | 'webhook';
  }): Promise<KoboApiResponse<KoboSyncLog>> {
    return postBackend<KoboSyncLog>('/sync/pull', params);
  },

  updateSyncSchedule(params: {
    formLinkId: string;
    syncEnabled: boolean;
    autoSyncIntervalMinutes: number;
  }): Promise<KoboApiResponse<KoboFormLink>> {
    return postBackend<KoboFormLink>('/sync/schedule', params);
  },

  registerWebhook(params: {
    formLinkId: string;
    webhookBaseUrl: string;
  }): Promise<KoboApiResponse<KoboFormLink>> {
    return postBackend<KoboFormLink>('/forms/register-webhook', params);
  },

  resolveSubmissionConflict(params: {
    submissionId: string;
    resolution: 'accept_upstream' | 'keep_local';
  }): Promise<KoboApiResponse<any>> {
    return postBackend<any>('/sync/resolve-conflict', params);
  }
};
