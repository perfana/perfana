'use client';

import { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material';
import { Business, Close, Search } from '@mui/icons-material';
import { useAuth } from '@/contexts/auth-context';
import { usePinnedSystems } from '@/hooks/usePinnedSystems';
import { useSystemsSummary } from '@/hooks/useSystemsSummary';
import { useOrganizationContext } from '@/lib/contexts/organization-context';
import type { SystemSummary } from '@/lib/api';
import { NoOrganizationMembership } from '@/components/NoOrganizationMembership';
import { NoOrganizationsExist } from '@/components/NoOrganizationsExist';
import { SystemCard } from '@/components/systems/SystemCard';
import { arrangeSystems } from '@/components/systems/system-summary';

export default function SystemsPage() {
  const { currentOrganizationId, isReady, isSelectorReadOnly, hasNoOrganizations, isAdmin, organizations } = useOrganizationContext();
  const { user } = useAuth();
  const { pinnedSystemIds, togglePin } = usePinnedSystems({ userId: user?.id, organizationId: currentOrganizationId });
  const canLoad = !hasNoOrganizations && (isSelectorReadOnly || isReady);
  const { systems, error, loading, retry } = useSystemsSummary({ organizationId: currentOrganizationId, enabled: canLoad });
  const [search, setSearch] = useState('');
  const { pinned, others } = useMemo(
    () => arrangeSystems(systems ?? [], search, pinnedSystemIds),
    [systems, search, pinnedSystemIds],
  );

  if (hasNoOrganizations) {
    return <NoOrganizationMembership />;
  }

  if (isAdmin && !isReady && organizations.length === 0) {
    return <NoOrganizationsExist />;
  }

  // Show prompt if org selection is required but not yet made
  if (!canLoad) {
    return (
      <Box sx={{ display: 'flex', minHeight: '60vh', alignItems: 'center', justifyContent: 'center' }}>
        <Box sx={{ textAlign: 'center' }}>
          <Business sx={{ fontSize: 48, color: 'text.secondary', mb: 2 }} />
          <Typography variant="h6" color="text.secondary" gutterBottom>
            Select an organization
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Choose an organization from the sidebar to view systems.
          </Typography>
        </Box>
      </Box>
    );
  }

  const renderGrid = (list: SystemSummary[]) => (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 360px), 1fr))' }}>
      {list.map((system) => (
        <SystemCard
          key={system.id}
          system={system}
          organizationId={currentOrganizationId}
          isPinned={pinnedSystemIds.has(system.id)}
          onTogglePin={togglePin}
        />
      ))}
    </Box>
  );

  return (
    <Container maxWidth="xl" sx={{ mt: 4, mb: 4 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 2, mb: 3 }}>
        <Typography variant="h4" component="h1">
          Systems Under Test
        </Typography>
        {!!systems?.length && (
          <TextField
            size="small"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search systems"
            sx={{ width: { xs: '100%', sm: 320 } }}
            slotProps={{
              htmlInput: { 'aria-label': 'Search systems' },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <Search fontSize="small" />
                  </InputAdornment>
                ),
                endAdornment: search && (
                  <InputAdornment position="end">
                    <IconButton size="small" aria-label="Clear search" onClick={() => setSearch('')}>
                      <Close fontSize="small" />
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
        )}
      </Box>

      {loading && (
        <Box display="flex" justifyContent="center" alignItems="center" minHeight="200px">
          <CircularProgress />
        </Box>
      )}

      {error && (
        <Alert severity="error" action={<Button color="inherit" size="small" onClick={retry}>Retry</Button>}>
          {error}
        </Alert>
      )}

      {systems?.length === 0 && (
        <Alert severity="info">No systems found. Systems will appear here once you start running tests.</Alert>
      )}

      {!!systems?.length && pinned.length + others.length === 0 && (
        <Typography color="text.secondary">No systems match &quot;{search.trim()}&quot;.</Typography>
      )}

      {pinned.length > 0 && (
        <Box component="section" aria-label="Pinned systems" sx={{ mb: 3 }}>
          <Typography variant="overline" component="h2" color="text.secondary">
            Pinned
          </Typography>
          {renderGrid(pinned)}
        </Box>
      )}

      {others.length > 0 && (
        <Box component="section" aria-label={pinned.length > 0 ? 'Other systems' : 'Systems'}>
          {pinned.length > 0 && (
            <Typography variant="overline" component="h2" color="text.secondary">
              Other systems
            </Typography>
          )}
          {renderGrid(others)}
        </Box>
      )}
    </Container>
  );
}
