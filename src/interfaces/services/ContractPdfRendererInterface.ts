/**
 * PORT (Stage 16/17): turns the text of a contract into a downloadable PDF. The use case decides WHAT the document says; an adapter decides how
 * it is drawn. No framework or file-system types cross this boundary.
 */
export interface ContractDocumentModel {
  title: string;
  reference: string;
  status: string;
  sections: Array<{ heading: string; paragraphs: string[] }>;
  signatories: string[];
}
export interface ContractPdfRendererInterface {
  render(document: ContractDocumentModel): Promise<Uint8Array>;
}
