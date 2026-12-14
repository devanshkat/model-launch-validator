globalThis.fetch = async () => {
    throw new Error('Unexpected real network access in test');
};
