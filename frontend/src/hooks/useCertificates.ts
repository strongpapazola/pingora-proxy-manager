import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

export interface Cert {
  id: number;
  domain: string;
  expires_at: number;
  used_by: string[];
}

export { certificateCoversHost } from "@/lib/certificateNames";

export interface CreateCertReq {
  domain: string;
  email: string;
  provider_id?: number;
}

export function useCertificates(refreshIssued = false) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["certs"],
    // Issuance continues after the 202 response. Refresh visible certificate lists.
    refetchInterval: refreshIssued ? 15_000 : false,
    queryFn: async () => {
      return (await api.request("/certs")) as Cert[];
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: CreateCertReq) => {
      return api.request("/certs", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["certs"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.request(`/certs/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["certs"] }),
    onError: () => queryClient.invalidateQueries({ queryKey: ["certs"] }),
  });

  return {
    certs: query.data || [],
    isLoading: query.isLoading,
    refetch: query.refetch,
    isFetching: query.isFetching,
    isError: query.isError,
    requestCert: createMutation.mutateAsync,
    deleteCert: deleteMutation.mutateAsync,
    isDeleting: deleteMutation.isPending,
  };
}
